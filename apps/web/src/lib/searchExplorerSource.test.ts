import { describe, expect, it } from "vitest";

import {
  buildSearchRoot,
  isSearchNodeId,
  searchNodeType,
  SEARCH_NODE_ID,
} from "./searchExplorerSource";
import type { SearchGroupResult } from "./searchResults";

function group(
  type: string,
  hitCount: number,
  hasMore = false,
): SearchGroupResult {
  return {
    type,
    hasMore,
    hits: Array.from({ length: hitCount }, (_, index) => ({
      id: `${type}-${index}`,
      type,
      title: `${type} ${index}`,
      subtitle: null,
      rank: 1,
      updatedAt: "2026-01-01T00:00:00.000Z",
      author: null,
      snippet: [],
    })),
  } as unknown as SearchGroupResult;
}

describe("buildSearchRoot", () => {
  it("orders the types the way every other surface does", () => {
    // Handed back deliberately out of order: the fixed order is what stops
    // the palette and Explorer disagreeing about where to look for a note.
    const root = buildSearchRoot([
      group("CHAT_MESSAGE", 1),
      group("NOTE", 2),
      group("ENTITY", 3),
    ]);

    expect(root.children.map((child) => child.id)).toEqual([
      "search:ENTITY",
      "search:NOTE",
      "search:CHAT_MESSAGE",
    ]);
  });

  it("leaves out a type that matched nothing", () => {
    // A folder with a zero beside it is noise in a tree, however useful it is
    // as a section header — the rule this module's own docstring calls out.
    const root = buildSearchRoot([group("ENTITY", 2), group("SESSION", 0)]);

    expect(root.children.map((child) => child.id)).toEqual(["search:ENTITY"]);
  });

  it("is an empty root when nothing matched at all", () => {
    const root = buildSearchRoot([]);

    expect(root).toMatchObject({ id: SEARCH_NODE_ID, count: 0, children: [] });
  });

  it("sums the per-type counts onto the root", () => {
    const root = buildSearchRoot([group("ENTITY", 3), group("NOTE", 2)]);

    expect(root.count).toBe(5);
    expect(root.children.map((child) => child.count)).toEqual([3, 2]);
  });

  it("marks a capped type as truncated, and the root with it", () => {
    // The server caps hits per type and reports hasMore. Printing 25 bare
    // told the reader a query matching half the campaign found exactly 25.
    const root = buildSearchRoot([
      group("ENTITY", 25, true),
      group("NOTE", 2, false),
    ]);

    expect(root.truncated).toBe(true);
    expect(root.children.map((child) => child.truncated)).toEqual([
      true,
      false,
    ]);
  });

  it("does not claim truncation when every type fitted", () => {
    const root = buildSearchRoot([group("ENTITY", 3), group("NOTE", 2)]);

    expect(root.truncated).toBe(false);
  });
});

describe("isSearchNodeId", () => {
  it("matches the root and its type children only", () => {
    expect(isSearchNodeId("search")).toBe(true);
    expect(isSearchNodeId("search:ENTITY")).toBe(true);
    expect(isSearchNodeId("entities:CHARACTER")).toBe(false);
    expect(isSearchNodeId("notes")).toBe(false);
    // Not a prefix match on the bare word: "searching" is somebody else's id.
    expect(isSearchNodeId("searching")).toBe(false);
  });
});

describe("searchNodeType", () => {
  it("round-trips the type a node narrows to", () => {
    const root = buildSearchRoot([group("NOTE", 1)]);

    expect(searchNodeType(root.children[0].id)).toBe("NOTE");
  });

  it("is null for the all-results root", () => {
    expect(searchNodeType(SEARCH_NODE_ID)).toBeNull();
  });

  it("is null for a node belonging to another source", () => {
    expect(searchNodeType("entities:CHARACTER")).toBeNull();
  });
});
