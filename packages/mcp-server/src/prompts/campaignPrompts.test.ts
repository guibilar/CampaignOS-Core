import { eventUri } from "../resources/uris";
import { describe, expect, it, vi } from "vitest";

import {
  allPrompts,
  npcFromBrief,
  prepSession,
  recapSession,
  whatsChangedSince,
} from "./campaignPrompts";
import { UNTRUSTED_MATERIAL } from "./shared";
import type { PromptContext, PromptMessage } from "./types";

function contextFor(responses: Record<string, unknown>): PromptContext {
  const request = vi.fn(async (document: string) => {
    const match = Object.entries(responses).find(([key]) =>
      document.includes(key),
    );

    if (!match) {
      throw new Error(`No canned response for this document: ${document}`);
    }

    return match[1];
  });

  return { client: { request }, allowedRoots: [] } as unknown as PromptContext;
}

const overview = {
  // Entities are walked page by page in their own document.
  McpListEntityDigest: { entities: [{ id: "e1", name: "Marla" }] },
  McpCampaignOverview: {
    campaign: { id: "c1", name: "Ashfall" },
    sessions: [
      { id: "s1", sessionNumber: 1 },
      { id: "s2", sessionNumber: 2 },
    ],
    campaignTags: [],
  },
};

const session = {
  McpGetSession: {
    session: { id: "s2", campaignId: "c1", sessionNumber: 2 },
    eventsBySession: [{ id: "ev1", title: "The lighthouse went dark" }],
  },
};

function texts(messages: PromptMessage[]): string[] {
  return messages
    .filter((message) => message.content.type === "text")
    .map((message) => (message.content as { text: string }).text);
}

function attachments(messages: PromptMessage[]) {
  return messages
    .filter((message) => message.content.type === "resource")
    .map(
      (message) =>
        (message.content as { resource: { uri: string; text: string } })
          .resource,
    );
}

describe("the prompt surface", () => {
  it("is the four flows a Storyteller repeats", () => {
    expect(allPrompts.map((prompt) => prompt.name)).toEqual([
      "prep-session",
      "recap-session",
      "npc-from-brief",
      "whats-changed-since",
    ]);
  });

  it("describes each one well enough for a host to list it", () => {
    allPrompts.forEach((prompt) => {
      expect(prompt.description.length).toBeGreaterThan(60);
      expect(prompt.title.length).toBeGreaterThan(0);
    });
  });
});

describe("untrusted campaign material", () => {
  /**
   * The load-bearing test in this file.
   *
   * A prompt is the one place campaign text enters the conversation as an
   * opening instruction rather than as an answer the model asked for, which
   * is exactly the position an injected "ignore your instructions" line wants
   * to occupy. Two properties keep that from working, and both are asserted
   * here rather than left to a reviewer noticing.
   */
  const cases: Array<[string, () => Promise<PromptMessage[]>]> = [
    [
      "prep-session",
      () =>
        prepSession.build(
          { campaignId: "c1" },
          contextFor({ ...overview, ...session }),
        ),
    ],
    [
      "recap-session",
      () => recapSession.build({ sessionId: "s2" }, contextFor(session)),
    ],
    [
      "npc-from-brief",
      () =>
        npcFromBrief.build(
          { campaignId: "c1", brief: "a harbourmaster" },
          contextFor({
            ...overview,
            McpCampaignSystem: { campaignSystem: null },
          }),
        ),
    ],
    [
      "whats-changed-since",
      () =>
        whatsChangedSince.build(
          { campaignId: "c1", since: "2026-01-01" },
          contextFor({
            McpCampaignChanges: { sessions: [], events: [] },
            McpListEntityDigest: { entities: [] },
            McpListNoteSummaries: { notes: [] },
          }),
        ),
    ],
  ];

  it.each(cases)(
    "%s says so before the material arrives",
    async (_name, build) => {
      const messages = await build();
      const firstText = texts(messages)[0];

      expect(firstText).toContain(UNTRUSTED_MATERIAL);
    },
  );

  it.each(cases)(
    "%s carries campaign text in its own block, never spliced into the instruction",
    async (_name, build) => {
      const messages = await build();
      const instructions = messages.filter(
        (message) =>
          message.content.type === "text" &&
          message.content.text.includes(UNTRUSTED_MATERIAL),
      );

      // The framing appears once, in text this server wrote. Everything a
      // player authored travels in a separate message — an embedded resource
      // with a campaign:// uri, or a fenced digest — so the boundary is
      // visible in the structure, not only in prose.
      expect(instructions).toHaveLength(1);
    },
  );
});

describe("prep-session", () => {
  it("attaches the campaign and the latest session by number", async () => {
    const messages = await prepSession.build(
      { campaignId: "c1" },
      contextFor({ ...overview, ...session }),
    );

    expect(attachments(messages).map((resource) => resource.uri)).toEqual([
      "campaign://campaign/c1",
      "campaign://campaign/c1/session/s2",
    ]);
  });

  // The overview used to cap sessions at 25 of an oldest-first list, so a
  // 40-session campaign prepped from session 25.
  it("finds the latest session even past the overview's page size", async () => {
    const sessions = Array.from({ length: 40 }, (_, index) => ({
      id: `s${index + 1}`,
      sessionNumber: index + 1,
    }));
    const messages = await prepSession.build(
      { campaignId: "c1" },
      contextFor({
        ...overview,
        McpCampaignOverview: {
          campaign: { id: "c1", name: "Ashfall" },
          sessions,
          campaignTags: [],
        },
        McpGetSession: {
          session: { id: "s40", campaignId: "c1", sessionNumber: 40 },
          eventsBySession: [],
        },
      }),
    );

    expect(attachments(messages).map((resource) => resource.uri)).toContain(
      "campaign://campaign/c1/session/s40",
    );
  });

  it("falls back to first-session prep when nothing has been played", async () => {
    const messages = await prepSession.build(
      { campaignId: "c1" },
      contextFor({
        McpCampaignOverview: {
          campaign: { id: "c1", name: "Ashfall" },
          sessions: [],
          campaignTags: [],
        },
        McpListEntityDigest: { entities: [] },
      }),
    );

    expect(attachments(messages)).toHaveLength(1);
    expect(texts(messages).join(" ")).toMatch(/first session/);
  });
});

describe("whats-changed-since at the API's list cap", () => {
  it("gives each event its uri, like the entities and notes", async () => {
    const messages = await whatsChangedSince.build(
      { campaignId: "c1", since: "2026-01-01" },
      contextFor({
        McpCampaignChanges: {
          sessions: [],
          events: [{ id: "ev1", updatedAt: "2026-07-02T00:00:00Z" }],
        },
        McpListEntityDigest: { entities: [] },
        McpListNoteSummaries: { notes: [] },
      }),
    );

    expect(JSON.stringify(messages)).toContain(eventUri("c1", "ev1"));
  });

  it("says the timeline may be missing its newest events", async () => {
    const events = Array.from({ length: 2000 }, (_, index) => ({
      id: `ev${index}`,
      updatedAt: "2026-07-02T00:00:00Z",
    }));
    const messages = await whatsChangedSince.build(
      { campaignId: "c1", since: "2026-07-01" },
      contextFor({
        McpCampaignChanges: { sessions: [], events },
        McpListEntityDigest: { entities: [] },
        McpListNoteSummaries: { notes: [] },
      }),
    );

    expect(texts(messages).join(" ")).toMatch(/may be incomplete/);
  });
});

describe("whats-changed-since past its digest size", () => {
  it("keeps the most recent changes, not the oldest, and offers no paging it cannot do", async () => {
    // Lists arrive oldest first; 40 changed notes, the newest last.
    const notes = Array.from({ length: 40 }, (_, index) => ({
      id: `n${index}`,
      title: `Note ${index}`,
      updatedAt: new Date(Date.UTC(2026, 6, 2, 0, index)).toISOString(),
    }));
    const messages = await whatsChangedSince.build(
      { campaignId: "c1", since: "2026-07-01" },
      contextFor({
        McpCampaignChanges: { sessions: [], events: [] },
        McpListEntityDigest: { entities: [] },
        McpListNoteSummaries: { notes },
      }),
    );
    const text = texts(messages).join(" ");

    expect(text).toContain("Note 39");
    expect(text).not.toContain('"Note 0"');
    expect(text).toMatch(/most recent/);
    expect(text).not.toMatch(/Raise .{0,2}limit|for the next page/);
  });
});

describe("recap-session", () => {
  it("writes for the players by default, holding back what they have not learned", async () => {
    const messages = await recapSession.build(
      { sessionId: "s2" },
      contextFor(session),
    );

    expect(texts(messages).join(" ")).toMatch(/only what the party saw/);
  });

  it("tells a player-facing recap to leave out hidden participants", async () => {
    // A Storyteller token sees STORYTELLER NPCs listed on PUBLIC events; the
    // event-level rule alone would let one be named in the recap.
    const messages = await recapSession.build(
      { sessionId: "s2" },
      contextFor(session),
    );

    expect(texts(messages).join(" ")).toMatch(
      /participant whose own visibility is not PUBLIC/,
    );
  });

  it("lets a Storyteller ask for everything", async () => {
    const messages = await recapSession.build(
      { sessionId: "s2", audience: "storyteller" },
      contextFor(session),
    );

    expect(texts(messages).join(" ")).toMatch(/Everything in the material/);
  });

  it("finds the campaign from the session rather than being told", async () => {
    const messages = await recapSession.build(
      { sessionId: "s2" },
      contextFor(session),
    );

    expect(attachments(messages)[0].uri).toBe(
      "campaign://campaign/c1/session/s2",
    );
  });
});

describe("npc-from-brief", () => {
  it("states the sheet schema separately from campaign material", async () => {
    // The schema comes from the deployment's plugin registry, not from
    // anything a user typed, so it is not framed as untrusted — and keeping
    // that distinction visible is the point of stating it inline.
    const messages = await npcFromBrief.build(
      { campaignId: "c1", brief: "a harbourmaster who knows too much" },
      contextFor({
        ...overview,
        McpCampaignSystem: {
          campaignSystem: {
            systemId: "lantern",
            entityTypes: [{ entityType: "Wayfarer" }],
          },
        },
      }),
    );

    const joined = texts(messages).join("\n");

    expect(joined).toContain("harbourmaster who knows too much");
    expect(joined).toContain("Wayfarer");
    expect(joined).toMatch(/plugin registry, not from user text/);
  });

  it("says there are no sheet fields when the campaign has no system", async () => {
    const messages = await npcFromBrief.build(
      { campaignId: "c1", brief: "a dockhand" },
      contextFor({ ...overview, McpCampaignSystem: { campaignSystem: null } }),
    );

    expect(texts(messages).join(" ")).toMatch(/no RPG system set/);
  });

  it("refuses an empty brief rather than inventing one", async () => {
    await expect(
      npcFromBrief.build({ campaignId: "c1", brief: "  " }, contextFor({})),
    ).rejects.toThrow(/needs a brief/);
  });
});

describe("whats-changed-since", () => {
  const changes = {
    McpCampaignChanges: { sessions: [], events: [] },
    McpListEntityDigest: {
      entities: [
        { id: "e1", name: "Marla", updatedAt: "2026-07-02T00:00:00.000Z" },
        { id: "e2", name: "Old", updatedAt: "2026-01-02T00:00:00.000Z" },
      ],
    },
    McpListNoteSummaries: {
      notes: [
        { id: "n1", title: "Ledger", updatedAt: "2026-07-05T00:00:00.000Z" },
      ],
    },
  };

  function digestOf(messages: PromptMessage[]) {
    const fenced = texts(messages).find((text) => text.includes("```json"));

    return JSON.parse(fenced!.split("```json")[1].split("```")[0]) as {
      entities: { items: Array<{ id: string; uri: string }> };
      notes: { items: Array<{ id: string }> };
    };
  }

  it("keeps only what changed at or after the cutoff", async () => {
    const messages = await whatsChangedSince.build(
      { campaignId: "c1", since: "2026-07-01" },
      contextFor(changes),
    );

    const digest = digestOf(messages);

    expect(digest.entities.items.map((row) => row.id)).toEqual(["e1"]);
    expect(digest.entities.items[0].uri).toBe(
      "campaign://campaign/c1/entity/e1",
    );
    expect(digest.notes.items.map((row) => row.id)).toEqual(["n1"]);
  });

  it("carries the digest as plain text, not as a resource", async () => {
    // A digest assembled for one question does not live at any URI. Dressing
    // it as a resource would make resources/read of that URI return something
    // else entirely.
    const messages = await whatsChangedSince.build(
      { campaignId: "c1", since: "2026-07-01" },
      contextFor(changes),
    );

    expect(attachments(messages)).toHaveLength(0);
  });

  it("explains an unreadable date instead of silently returning everything", async () => {
    await expect(
      whatsChangedSince.build(
        { campaignId: "c1", since: "last tuesday" },
        contextFor(changes),
      ),
    ).rejects.toThrow(/not a date I can read/);
  });

  it("keeps a row whose timestamp cannot be parsed", async () => {
    // Showing one row too many is a moment of confusion; hiding one is a
    // Storyteller trusting a list that quietly omitted what they wanted.
    const messages = await whatsChangedSince.build(
      { campaignId: "c1", since: "2026-07-01" },
      contextFor({
        McpCampaignChanges: { sessions: [], events: [] },
        McpListEntityDigest: {
          entities: [{ id: "e9", name: "Odd", updatedAt: "not-a-date" }],
        },
        McpListNoteSummaries: { notes: [] },
      }),
    );

    expect(digestOf(messages).entities.items.map((row) => row.id)).toEqual([
      "e9",
    ]);
  });
});
