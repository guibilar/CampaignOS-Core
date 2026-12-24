import { describe, expect, it, vi } from "vitest";

import { readTools } from "./readTools";
import type { ToolContext, ToolDefinition } from "./types";

function contextFor(responses: Record<string, unknown>): ToolContext {
  const request = vi.fn(async (document: string) => {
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
    images: { allowedRoots: [], allowRemote: false },
  } as unknown as ToolContext;
}

function tool(name: string): ToolDefinition {
  const found = readTools.find((candidate) => candidate.name === name);

  expect(found, `no read tool named ${name}`).toBeDefined();

  return found!;
}

describe("URIs on returned records", () => {
  it("stamps every campaign in a list", async () => {
    const result = await tool("list_campaigns").handler(
      {},
      contextFor({
        McpListCampaigns: { campaigns: [{ id: "c1", name: "Ashfall" }] },
      }),
    );

    // A paged envelope like every other list tool. It used to return a bare
    // array with no cap and no truncation notice — the one unbounded payload
    // in the surface, on the tool the server instructions send a model to
    // first.
    const data = result.data as { items: Array<{ uri: string }> };

    expect(data.items[0].uri).toBe("campaign://campaign/c1");
  });

  it("stamps every entity a search returns", async () => {
    const result = await tool("search_entities").handler(
      { campaignId: "c1" },
      contextFor({
        McpSearchEntities: {
          entities: [{ id: "e1", name: "Marla", pageCursor: "t|e1" }],
        },
      }),
    );

    const data = result.data as { items: Array<{ uri: string }> };

    expect(data.items[0].uri).toBe("campaign://campaign/c1/entity/e1");
    // Paging plumbing, stripped before it reaches the reader.
    expect(data.items[0]).not.toHaveProperty("pageCursor");
  });

  it("stamps notes and sessions the same way", async () => {
    // McpListNoteSummaries, not McpListNotes: a search with no query no longer
    // pulls every note's body over the wire to return a list of titles.
    const notes = await tool("search_notes").handler(
      { campaignId: "c1" },
      contextFor({
        McpListNoteSummaries: { notes: [{ id: "n1", title: "Ledger" }] },
      }),
    );
    const sessions = await tool("list_sessions").handler(
      { campaignId: "c1" },
      contextFor({ McpListSessions: { sessions: [{ id: "s1" }] } }),
    );

    expect((notes.data as { items: Array<{ uri: string }> }).items[0].uri).toBe(
      "campaign://campaign/c1/note/n1",
    );
    expect(
      (sessions.data as { items: Array<{ uri: string }> }).items[0].uri,
    ).toBe("campaign://campaign/c1/session/s1");
  });
});

describe("resource_link blocks", () => {
  it("comes back from a detail tool for the record it fetched", async () => {
    const result = await tool("get_entity").handler(
      { id: "e1" },
      contextFor({
        McpGetEntity: {
          entity: { id: "e1", campaignId: "c1", name: "Marla" },
        },
        McpListRelationships: { relationships: [] },
      }),
    );

    expect(result.links).toEqual([
      {
        type: "resource_link",
        uri: "campaign://campaign/c1/entity/e1",
        name: "Marla",
        mimeType: "application/json",
      },
    ]);
  });

  it("names the session by its number", async () => {
    const result = await tool("get_session").handler(
      { id: "s2" },
      contextFor({
        McpGetSession: {
          session: { id: "s2", campaignId: "c1", sessionNumber: 2 },
          eventsBySession: [],
        },
      }),
    );

    expect(result.links?.[0]).toMatchObject({
      uri: "campaign://campaign/c1/session/s2",
      name: "Session 2",
    });
  });

  it("is not emitted by list tools", async () => {
    // Twenty-five link blocks would bury the payload they were meant to
    // annotate, so a list carries its URIs inside the records instead.
    const search = await tool("search_entities").handler(
      { campaignId: "c1" },
      contextFor({
        McpSearchEntities: { entities: [{ id: "e1" }, { id: "e2" }] },
      }),
    );
    const notes = await tool("search_notes").handler(
      { campaignId: "c1" },
      contextFor({
        McpListNoteSummaries: { notes: [{ id: "n1", title: "a" }] },
      }),
    );

    expect(search.links).toBeUndefined();
    expect(notes.links).toBeUndefined();
  });

  it("throws rather than returning a link for a record that is not there", async () => {
    // Was `{ data: { error: "..." } }`, which a host reads as a successful
    // call whose payload happens to contain the word "error" — no isError, and
    // none of toErrorResult's hint machinery. Resources already threw for the
    // same condition; both halves agree now.
    await expect(
      tool("get_note").handler(
        { id: "n1" },
        contextFor({ McpGetNote: { note: null } }),
      ),
    ).rejects.toThrow("No such note, or you cannot see it.");
  });
});
