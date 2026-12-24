import { describe, expect, it, vi } from "vitest";

import {
  allResources,
  campaignResource,
  entityResource,
  noteResource,
  readCampaignOverview,
  sessionResource,
} from "./campaignResources";
import type { ResourceContext } from "./types";

/**
 * A context whose client answers each document with a canned payload.
 *
 * Keyed on a fragment of the operation name so a renamed document fails
 * loudly here rather than silently returning undefined.
 */
function contextFor(
  responses: Record<string, unknown>,
): ResourceContext & { requests: string[] } {
  const requests: string[] = [];

  const request = vi.fn(async (document: string) => {
    requests.push(document);

    const match = Object.entries(responses).find(([key]) =>
      document.includes(key),
    );

    if (!match) {
      throw new Error(`No canned response for this document: ${document}`);
    }

    return match[1];
  });

  return {
    client: { request },
    allowedRoots: [],
    requests,
  } as unknown as ResourceContext & { requests: string[] };
}

describe("resource definitions", () => {
  it("publishes five templates, each with a distinct name", () => {
    expect(allResources.map((resource) => resource.name)).toEqual([
      "campaign",
      "entity",
      "note",
      "session",
      // Added last, and the reason is in campaignResources.ts: an event is
      // referenced by four write tools and re-read all through a recap, and it
      // was the only such record with no URI to point at.
      "event",
    ]);
  });

  it("enumerates only the campaign template", () => {
    // Listing every entity of every campaign is an unbounded fan-out to
    // answer a question nobody asked. Campaigns are already bounded by
    // membership, so those enumerate.
    expect(campaignResource.list).toBeDefined();
    expect(entityResource.list).toBeUndefined();
    expect(noteResource.list).toBeUndefined();
    expect(sessionResource.list).toBeUndefined();
  });
});

describe("reading a campaign", () => {
  it("stamps every listed record with its own URI", async () => {
    const context = contextFor({
      McpCampaignOverview: {
        campaign: { id: "c1", name: "Ashfall" },
        sessions: [{ id: "s1", sessionNumber: 3 }],
        campaignTags: [],
      },
      McpListEntityDigest: { entities: [{ id: "e1", name: "Marla" }] },
    });

    const payload = (await campaignResource.read(
      { campaignId: "c1" },
      context,
    )) as {
      uri: string;
      entities: { items: Array<{ uri: string }> };
      sessions: { items: Array<{ uri: string }> };
    };

    expect(payload.uri).toBe("campaign://campaign/c1");
    expect(payload.entities.items[0].uri).toBe(
      "campaign://campaign/c1/entity/e1",
    );
    expect(payload.sessions.items[0].uri).toBe(
      "campaign://campaign/c1/session/s1",
    );
  });

  // One offset used to page all three lists, so paging the entity roster
  // skipped the first sessions and tags and reported them as an empty last
  // page.
  it("pages only the entity roster", async () => {
    const context = contextFor({
      McpCampaignOverview: {
        campaign: { id: "c1", name: "Ashfall" },
        sessions: [
          { id: "s1", sessionNumber: 1 },
          { id: "s2", sessionNumber: 2 },
        ],
        campaignTags: [{ id: "t1", name: "ally" }],
      },
      McpListEntityDigest: {
        entities: Array.from({ length: 4 }, (_, index) => ({
          id: `e${index}`,
          name: `E${index}`,
        })),
      },
    });

    const payload = await readCampaignOverview("c1", context, 2, 2);
    const entities = payload.entities as { items: Array<{ id: string }> };
    const sessions = payload.sessions as {
      items: Array<{ id: string }>;
      truncated?: unknown;
    };
    const tags = payload.tags as { items: unknown[] };

    expect(entities.items.map((entity) => entity.id)).toEqual(["e2", "e3"]);
    expect(sessions.items.map((each) => each.id)).toEqual(["s1", "s2"]);
    expect(sessions.truncated).toBeUndefined();
    expect(tags.items).toHaveLength(1);
  });

  it("refuses a campaign it cannot see without confirming it exists", async () => {
    const context = contextFor({ McpCampaignOverview: { campaign: null } });

    await expect(
      campaignResource.read({ campaignId: "c1" }, context),
    ).rejects.toThrow("No such campaign, or you cannot see it.");
  });
});

describe("reading a record", () => {
  it("resolves an entity through the same guarded query the tool uses", async () => {
    const context = contextFor({
      McpGetEntity: { entity: { id: "e1", campaignId: "c1", name: "Marla" } },
    });

    const payload = (await entityResource.read(
      { campaignId: "c1", entityId: "e1" },
      context,
    )) as { uri: string; name: string };

    expect(payload.uri).toBe("campaign://campaign/c1/entity/e1");
    expect(payload.name).toBe("Marla");
    // One request, by id — the URI's campaign segment is a cross-check, never
    // a lookup key, so it cannot be used to widen what is asked for.
    expect(context.requests).toHaveLength(1);
  });

  it("refuses a URI whose campaign disagrees with the record", async () => {
    // Nothing escalates here — the API authorized the entity by its own id —
    // but serving it would file someone's NPC under the wrong campaign.
    const context = contextFor({
      McpGetEntity: { entity: { id: "e1", campaignId: "c1", name: "Marla" } },
    });

    await expect(
      entityResource.read({ campaignId: "OTHER", entityId: "e1" }, context),
    ).rejects.toThrow(/belongs to a different campaign/);
  });

  it("applies the same cross-check to notes and sessions", async () => {
    const noteContext = contextFor({
      McpGetNote: { note: { id: "n1", campaignId: "c1", title: "Ledger" } },
    });
    const sessionContext = contextFor({
      McpGetSession: {
        session: { id: "s1", campaignId: "c1", sessionNumber: 3 },
        eventsBySession: [],
      },
    });

    await expect(
      noteResource.read({ campaignId: "OTHER", noteId: "n1" }, noteContext),
    ).rejects.toThrow(/belongs to a different campaign/);
    await expect(
      sessionResource.read(
        { campaignId: "OTHER", sessionId: "s1" },
        sessionContext,
      ),
    ).rejects.toThrow(/belongs to a different campaign/);
  });

  it("gives the same answer for a missing record and a forbidden one", async () => {
    // Matching how the API's own guards behave: a Player walking note ids
    // should not be able to learn which ones the Storyteller is keeping.
    const context = contextFor({ McpGetNote: { note: null } });

    await expect(
      noteResource.read({ campaignId: "c1", noteId: "n1" }, context),
    ).rejects.toThrow("No such note, or you cannot see it.");
  });
});

describe("campaignId completion", () => {
  it("offers only campaigns the token can already list", async () => {
    const context = contextFor({
      McpListCampaigns: {
        campaigns: [
          { id: "c1", name: "Ashfall" },
          { id: "c2", name: "Blackwater" },
        ],
      },
    });

    const complete = campaignResource.complete?.campaignId;

    expect(await complete?.("", context)).toEqual(["c1", "c2"]);
    expect(await complete?.("black", context)).toEqual(["c2"]);
    expect(await complete?.("c1", context)).toEqual(["c1"]);
  });
});
