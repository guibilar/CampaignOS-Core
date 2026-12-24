import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it, vi } from "vitest";

import {
  LIST_ENTITY_DIGEST,
  LIST_NOTES,
  LIST_NOTE_SUMMARIES,
  LIST_RELATIONSHIPS,
  SEARCH_ENTITIES,
} from "./operations";
import {
  API_PAGE_SIZE,
  MAX_API_PAGES,
  entityPageCursor,
  requestAllPages,
  withIncomplete,
  withoutPageCursor,
} from "./paging";

function rows(from: number, count: number) {
  return Array.from({ length: count }, (_, i) => ({ id: `r${from + i}` }));
}

describe("requestAllPages", () => {
  it("follows `after` past a full page to the newest rows", async () => {
    const request = vi
      .fn()
      .mockResolvedValueOnce({ notes: rows(0, API_PAGE_SIZE) })
      .mockResolvedValueOnce({ notes: rows(API_PAGE_SIZE, 100) });

    const result = await requestAllPages(
      { request },
      "query",
      { campaignId: "c1" },
      "notes",
    );

    expect(result.items).toHaveLength(API_PAGE_SIZE + 100);
    expect(result.incomplete).toBe(false);
    expect(request).toHaveBeenNthCalledWith(1, "query", {
      campaignId: "c1",
      first: API_PAGE_SIZE,
      after: null,
    });
    expect(request).toHaveBeenNthCalledWith(2, "query", {
      campaignId: "c1",
      first: API_PAGE_SIZE,
      after: `r${API_PAGE_SIZE - 1}`,
    });
  });

  it("continues from the cursor accessor's value when one is given", async () => {
    const page = (from: number, count: number) =>
      rows(from, count).map((row) => ({
        ...row,
        pageCursor: `2026-01-01T00:00:00.000Z|${row.id}`,
      }));
    const request = vi
      .fn()
      .mockResolvedValueOnce({ entities: page(0, API_PAGE_SIZE) })
      .mockResolvedValueOnce({ entities: page(API_PAGE_SIZE, 1) });

    await requestAllPages({ request }, "query", {}, "entities", {
      cursor: entityPageCursor,
    });

    expect(request).toHaveBeenNthCalledWith(2, "query", {
      first: API_PAGE_SIZE,
      after: `2026-01-01T00:00:00.000Z|r${API_PAGE_SIZE - 1}`,
    });
  });

  // A bare-id cursor is looked up through the viewer's visibility, so a walk
  // whose last row was hidden mid-walk failed. Every entities document a walk
  // pages through has to carry the lookup-free cursor.
  it.each([
    ["LIST_ENTITY_DIGEST", LIST_ENTITY_DIGEST],
    ["SEARCH_ENTITIES", SEARCH_ENTITIES],
    // Notes and relationships had the same failure: a walk whose last note
    // was made PRIVATE, or whose last edge lost an endpoint to STORYTELLER,
    // died with "Invalid pagination cursor".
    ["LIST_NOTES", LIST_NOTES],
    ["LIST_NOTE_SUMMARIES", LIST_NOTE_SUMMARIES],
    ["LIST_RELATIONSHIPS", LIST_RELATIONSHIPS],
  ])("%s selects pageCursor", (_name, document) => {
    expect(document).toMatch(/\bpageCursor\b/);
  });

  it("continues from a selected pageCursor even with no accessor", async () => {
    const page = (from: number, count: number) =>
      rows(from, count).map((row) => ({
        ...row,
        pageCursor: `2026-01-01T00:00:00.000Z|${row.id}`,
      }));
    const request = vi
      .fn()
      .mockResolvedValueOnce({ notes: page(0, API_PAGE_SIZE) })
      .mockResolvedValueOnce({ notes: page(API_PAGE_SIZE, 1) });

    await requestAllPages({ request }, "query", {}, "notes");

    expect(request).toHaveBeenNthCalledWith(2, "query", {
      first: API_PAGE_SIZE,
      after: `2026-01-01T00:00:00.000Z|r${API_PAGE_SIZE - 1}`,
    });
  });

  it("strips the cursor from rows handed to a reader", () => {
    expect(
      withoutPageCursor([{ id: "n1", title: "T", pageCursor: "x|n1" }]),
    ).toEqual([{ id: "n1", title: "T" }]);
  });

  it("stops after one call when the first page is short", async () => {
    const request = vi.fn().mockResolvedValue({ notes: rows(0, 3) });

    const result = await requestAllPages({ request }, "query", {}, "notes");

    expect(request).toHaveBeenCalledTimes(1);
    expect(result).toEqual({ items: rows(0, 3), incomplete: false });
  });

  it("says so when the page bound runs out before the rows do", async () => {
    let next = 0;
    const request = vi.fn(async () => {
      const page = rows(next, API_PAGE_SIZE);
      next += API_PAGE_SIZE;
      return { notes: page };
    });

    const result = await requestAllPages({ request }, "query", {}, "notes");

    expect(request).toHaveBeenCalledTimes(MAX_API_PAGES);
    expect(result.incomplete).toBe(true);
    expect(withIncomplete({ items: [] }, result, "notes").incomplete).toMatch(
      /Only the first/,
    );
  });
});

/**
 * API_PAGE_SIZE is a mirror of the API's keyset page sizes, and requestAllPages
 * treats a page shorter than it as the end. If the API ever lowered one of
 * those constants, every walk would stop after its first page and report
 * itself complete. Read straight off apps/api's source — the same trick
 * operations.test.ts uses for the schema — so that drift fails here.
 */
describe("requestAllPages with walk options", () => {
  it("asks for the smaller page size and treats a page short of it as the end", async () => {
    const request = vi
      .fn()
      .mockResolvedValueOnce({ notes: rows(0, 50) })
      .mockResolvedValueOnce({ notes: rows(50, 7) });

    const result = await requestAllPages({ request }, "query", {}, "notes", {
      pageSize: 50,
    });

    expect(request).toHaveBeenCalledTimes(2);
    expect(request.mock.calls[0]![1]).toMatchObject({ first: 50 });
    expect(result).toEqual({ items: rows(0, 57), incomplete: false });
  });

  it("stops and reports incomplete once the budget is spent", async () => {
    let next = 0;
    const request = vi.fn(async () => {
      const page = rows(next, 10).map((row) => ({ ...row, size: 100 }));
      next += 10;
      return { notes: page };
    });

    const result = await requestAllPages<{ id: string; size: number }>(
      { request },
      "query",
      {},
      "notes",
      {
        pageSize: 10,
        maxPages: 100,
        budget: { max: 2500, measure: (row) => row.size },
      },
    );

    // 1000 per page: the budget is crossed on the third.
    expect(request).toHaveBeenCalledTimes(3);
    expect(result.incomplete).toBe(true);
  });
});

describe("API_PAGE_SIZE", () => {
  const apiSrc = join(
    dirname(fileURLToPath(import.meta.url)),
    "..",
    "..",
    "..",
    "..",
    "apps",
    "api",
    "src",
    "modules",
  );

  it.each([
    [
      "ENTITIES_PAGE_SIZE",
      join("entities", "graphql", "resolvers", "Query.ts"),
    ],
    ["NOTES_PAGE_SIZE", join("notes", "graphql", "page.ts")],
    [
      "RELATIONSHIPS_PAGE_SIZE",
      join("relationships", "graphql", "resolvers", "Query.ts"),
    ],
  ])("matches apps/api's %s", (name, file) => {
    const source = readFileSync(join(apiSrc, file), "utf-8");
    const match = new RegExp(`export const ${name} = (\\d+);`).exec(source);

    expect(match, `${name} not found in ${file}`).not.toBeNull();
    expect(Number(match![1])).toBe(API_PAGE_SIZE);
  });
});
