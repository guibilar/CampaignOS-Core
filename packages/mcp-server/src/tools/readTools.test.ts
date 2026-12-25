import { describe, expect, it, vi } from "vitest";

import { CampaignOSError } from "../client/errors";
import {
  getEntity,
  getNote,
  listCampaigns,
  listEvents,
  listRelationships,
  listSessions,
  searchCampaign,
} from "./readTools";
import { allTools } from "../server";
import type { ToolContext } from "./types";

function contextReturning(relationships: Array<{ type: string }>): ToolContext {
  return {
    client: { request: vi.fn().mockResolvedValue({ relationships }) },
    allowedRoots: [],
  } as unknown as ToolContext;
}

function edges(...types: string[]) {
  return types.map((type, index) => ({ id: `edge-${index}`, type }));
}

describe("list_relationships typesInUse", () => {
  it("reports the distinct types already authored, sorted", async () => {
    const result = await listRelationships.handler(
      { campaignId: "c1" },
      contextReturning(edges("LEADS", "KNOWS", "LEADS")),
    );

    expect((result.data as { typesInUse: string[] }).typesInUse).toEqual([
      "KNOWS",
      "LEADS",
    ]);
  });

  it("covers every edge even when the returned list is truncated", async () => {
    // The point of computing this before truncation: a vocabulary drawn from
    // only the first page would read as "RARE_TYPE is not used here", and the
    // model would coin a near-duplicate of a type that already exists.
    const many = [...edges(...new Array(40).fill("COMMON")), ...edges("RARE")];

    const result = await listRelationships.handler(
      { campaignId: "c1", limit: 5 },
      contextReturning(many),
    );

    const data = result.data as {
      items: unknown[];
      truncated?: unknown;
      typesInUse: string[];
    };

    expect(data.items).toHaveLength(5);
    expect(data.truncated).toBeDefined();
    expect(data.typesInUse).toEqual(["COMMON", "RARE"]);
  });

  it("distinguishes spellings rather than folding them together", async () => {
    // Deliberately not case-normalized: these really are distinct types to
    // the server, and hiding that would defeat the purpose of showing them.
    const result = await listRelationships.handler(
      { campaignId: "c1" },
      contextReturning(edges("Ally", "ally", "ALLY")),
    );

    expect((result.data as { typesInUse: string[] }).typesInUse).toEqual([
      "ALLY",
      "Ally",
      "ally",
    ]);
  });

  it("reports an empty vocabulary for a campaign with no edges", async () => {
    const result = await listRelationships.handler(
      { campaignId: "c1" },
      contextReturning([]),
    );

    expect((result.data as { typesInUse: string[] }).typesInUse).toEqual([]);
  });
});

describe("relationship vocabulary guidance", () => {
  it("points get_system_schema at link_entities", () => {
    const tool = allTools.find((t) => t.name === "get_system_schema");

    expect(tool?.description).toContain("link_entities");
  });

  it("tells link_entities where to find an existing vocabulary", () => {
    const tool = allTools.find((t) => t.name === "link_entities");

    expect(tool?.description).toContain("get_system_schema");
    expect(tool?.description).toContain("list_relationships");
  });

  it("explains why a free-string type still needs to match", () => {
    // Without the reason, "prefer an existing type" reads as style advice and
    // gets ignored the moment the model has a better-sounding phrase.
    const tool = allTools.find((t) => t.name === "link_entities");

    expect(tool?.description).toMatch(
      /colour separately|three unrelated types/,
    );
  });
});

describe("list_relationships past the API's first page", () => {
  it("includes the types of edges beyond the oldest 500", async () => {
    const firstPage = Array.from({ length: 500 }, (_, i) => ({
      id: `edge-${i}`,
      type: "OLD",
    }));
    const request = vi
      .fn()
      .mockResolvedValueOnce({ relationships: firstPage })
      .mockResolvedValueOnce({
        relationships: [{ id: "edge-500", type: "NEWEST" }],
      });

    const result = await listRelationships.handler({ campaignId: "c1" }, {
      client: { request },
      allowedRoots: [],
    } as unknown as ToolContext);

    expect(request).toHaveBeenCalledTimes(2);
    expect((result.data as { typesInUse: string[] }).typesInUse).toEqual([
      "NEWEST",
      "OLD",
    ]);
  });
});

describe("lists the API caps without paging", () => {
  function contextWith(data: unknown): ToolContext {
    return {
      client: { request: vi.fn().mockResolvedValue(data) },
      allowedRoots: [],
    } as unknown as ToolContext;
  }

  // `events` takes no paging arguments and stops at MAX_TIMELINE_EVENTS
  // (2000), oldest first, so a full list used to read as "This is the last
  // page" while the newest events — including any just created — were
  // missing.
  it("flags a 2000-event timeline as possibly incomplete", async () => {
    const events = Array.from({ length: 2000 }, (_, index) => ({
      id: `ev${index}`,
    }));

    const result = await listEvents.handler(
      { campaignId: "c1" },
      contextWith({ events }),
    );

    expect((result.data as { incomplete?: string }).incomplete).toMatch(
      /may be incomplete/,
    );
  });

  it("does not flag a 500-event timeline, which the API returns whole", async () => {
    const events = Array.from({ length: 500 }, (_, index) => ({
      id: `ev${index}`,
    }));

    const result = await listEvents.handler(
      { campaignId: "c1" },
      contextWith({ events }),
    );

    expect((result.data as { incomplete?: string }).incomplete).toBeUndefined();
  });

  // The API caps campaigns and scenarios each on their own.
  it("does not flag campaigns and scenarios that only add up to the cap", async () => {
    const rows = (prefix: string, length: number) =>
      Array.from({ length }, (_, index) => ({ id: `${prefix}${index}` }));
    const run = (campaigns: unknown[], myScenarios: unknown[]) =>
      listCampaigns.handler({}, contextWith({ campaigns, myScenarios }));

    const both = await run(rows("c", 300), rows("s", 300));
    expect((both.data as { incomplete?: string }).incomplete).toBeUndefined();

    const full = await run(rows("c", 3), rows("s", 500));
    expect((full.data as { incomplete?: string }).incomplete).toMatch(
      /may be incomplete/,
    );
  });

  it("says nothing for a list under the cap", async () => {
    const result = await listSessions.handler(
      { campaignId: "c1" },
      contextWith({ sessions: [{ id: "s1" }] }),
    );

    expect((result.data as { incomplete?: string }).incomplete).toBeUndefined();
  });

  it("describes sessions in the order they actually come back", () => {
    expect(listSessions.description).toMatch(/oldest first/);
    expect(listSessions.description).not.toMatch(/newest information first/);
  });
});

describe("search_campaign hit uris", () => {
  // Sessions have a resource (campaign://campaign/<c>/session/<s>); their
  // hits used to carry no uri, so a matched session summary needed a second
  // lookup to re-read.
  it("links a session hit to its resource", async () => {
    const context = {
      client: {
        request: vi.fn().mockResolvedValue({
          searchCampaign: {
            totalCount: 1,
            groups: [
              {
                type: "SESSION",
                hasMore: false,
                hits: [
                  {
                    type: "SESSION",
                    id: "s1",
                    title: "Session 1",
                    snippet: [],
                  },
                ],
              },
            ],
          },
        }),
      },
      allowedRoots: [],
    } as unknown as ToolContext;

    const result = await searchCampaign.handler(
      { campaignId: "c1", query: "lighthouse" },
      context,
    );
    const groups = (
      result.data as { groups: Array<{ hits: Array<{ uri?: string }> }> }
    ).groups;

    expect(groups[0]!.hits[0]!.uri).toBe("campaign://campaign/c1/session/s1");
  });

  it("carries each hit's visibility so a Storyteller can tell what is hidden", async () => {
    const context = {
      client: {
        request: vi.fn().mockResolvedValue({
          searchCampaign: {
            totalCount: 1,
            groups: [
              {
                type: "CHAT_MESSAGE",
                hasMore: false,
                hits: [
                  {
                    type: "CHAT_MESSAGE",
                    id: "m1",
                    title: null,
                    visibility: "STORYTELLER",
                    author: { user: { displayName: "Storyteller" } },
                    snippet: [{ text: "the cult meets at dawn" }],
                  },
                ],
              },
            ],
          },
        }),
      },
      allowedRoots: [],
    } as unknown as ToolContext;

    const result = await searchCampaign.handler(
      { campaignId: "c1", query: "cult" },
      context,
    );
    const hit = (
      result.data as {
        groups: Array<{ hits: Array<{ visibility?: string; uri?: string }> }>;
      }
    ).groups[0]!.hits[0]!;

    expect(hit.visibility).toBe("STORYTELLER");
    expect(hit.uri).toBeUndefined();
  });
});

describe("list_campaigns", () => {
  it("includes scenario workspaces alongside campaigns", async () => {
    const context = {
      client: {
        request: vi.fn().mockResolvedValue({
          campaigns: [{ id: "c1", name: "Live", kind: "CAMPAIGN" }],
          myScenarios: [
            { id: "s1", name: "Prep", kind: "SCENARIO" },
            { id: "c1", name: "Live", kind: "CAMPAIGN" },
          ],
        }),
      },
    } as unknown as ToolContext;

    const result = await listCampaigns.handler({}, context);
    const items = (result.data as { items: Array<{ id: string }> }).items;

    expect(items.map((item) => item.id)).toEqual(["c1", "s1"]);
  });
});

describe("get_entity sheet redaction", () => {
  it("says a redacted sheet is hidden rather than letting it read as empty", async () => {
    const request = vi.fn(async (document: string) =>
      document.includes("McpGetEntity")
        ? {
            entity: {
              id: "e1",
              campaignId: "c1",
              name: "Gruk",
              canViewSheet: false,
              extensionValues: {},
            },
          }
        : { relationships: [] },
    );
    const context = { client: { request } } as unknown as ToolContext;

    const result = await getEntity.handler({ id: "e1" }, context);

    expect((result.data as { sheetNote?: string }).sheetNote).toMatch(
      /hidden from your token, not empty/,
    );
  });
});

describe("rate-limit hint", () => {
  it("says how long to wait when the API reports it", () => {
    expect(
      new CampaignOSError("Too many requests.", "TOO_MANY_REQUESTS", 12_300)
        .hint,
    ).toMatch(/about 13 seconds/);
    expect(
      new CampaignOSError("Too many requests.", "TOO_MANY_REQUESTS").hint,
    ).toBe("Rate limited. Wait before retrying.");
  });
});

describe("caller-level hints", () => {
  it("says an archived campaign is read-only", () => {
    expect(
      new CampaignOSError("This campaign is archived.", "BAD_USER_INPUT").hint,
    ).toMatch(/archived and read-only/);
    expect(
      new CampaignOSError("Name is required.", "BAD_USER_INPUT").hint,
    ).toBe(null);
  });

  it("mentions a banned account for UNAUTHENTICATED", () => {
    expect(
      new CampaignOSError("Not signed in.", "UNAUTHENTICATED").hint,
    ).toMatch(/banned/);
  });
});

describe("get_note includeImages", () => {
  const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

  function noteContext(
    count: number,
    bytes: (index: number) => Uint8Array = () => PNG,
  ) {
    const attachments = Array.from({ length: count }, (_, index) => ({
      url: `/uploads/n1/${index}.png`,
      mimeType: "image/png",
    }));
    const fetchUpload = vi.fn(async (path: string) => ({
      bytes: bytes(Number(/(\d+)\.png$/.exec(path)?.[1])),
      mimeType: "image/png",
    }));

    return {
      fetchUpload,
      context: {
        client: {
          request: vi.fn().mockResolvedValue({
            note: {
              id: "n1",
              campaignId: "c1",
              title: "Handouts",
              attachments,
            },
          }),
          fetchUpload,
        },
        allowedRoots: [],
      } as unknown as ToolContext,
    };
  }

  it("inlines at most five images and lists the rest by path", async () => {
    const { context, fetchUpload } = noteContext(7);

    const result = await getNote.handler(
      { id: "n1", includeImages: true },
      context,
    );

    expect(result.images).toHaveLength(5);
    // The rest are never downloaded.
    expect(fetchUpload).toHaveBeenCalledTimes(5);
    const notes = (result.data as { imageNotes: string[] }).imageNotes;
    expect(notes.join(" ")).toContain("/uploads/n1/5.png");
    expect(notes.join(" ")).toContain("/uploads/n1/6.png");
  });

  it("stops at the per-call byte budget", async () => {
    // Five images just under the 1MB per-image cap total well past 4MB.
    const big = new Uint8Array(1000 * 1024);
    big.set(PNG);
    const { context, fetchUpload } = noteContext(5, () => big);

    const result = await getNote.handler(
      { id: "n1", includeImages: true },
      context,
    );

    expect(result.images).toHaveLength(4);
    // The fifth read is asked for no more than what is left of the budget.
    const lastLimit = fetchUpload.mock.calls.at(-1)?.[1] as {
      maxBytes: number;
    };
    expect(lastLimit.maxBytes).toBeLessThan(1024 * 1024);
    expect(
      (result.data as { imageNotes: string[] }).imageNotes.join(" "),
    ).toContain("/uploads/n1/4.png");
  });
});

describe("list_relationships paging cursor", () => {
  it("walks on pageCursor and keeps it out of the result", async () => {
    const page = (from: number, count: number) =>
      Array.from({ length: count }, (_, i) => ({
        id: `edge-${from + i}`,
        type: "KNOWS",
        pageCursor: `2026-01-01T00:00:00.000Z|edge-${from + i}`,
      }));
    const request = vi
      .fn()
      .mockResolvedValueOnce({ relationships: page(0, 500) })
      .mockResolvedValueOnce({ relationships: page(500, 1) });

    const result = await listRelationships.handler({ campaignId: "c1" }, {
      client: { request },
      allowedRoots: [],
    } as unknown as ToolContext);

    expect(request.mock.calls[1][1]).toMatchObject({
      after: "2026-01-01T00:00:00.000Z|edge-499",
    });
    expect(JSON.stringify(result.data)).not.toContain("pageCursor");
  });
});
