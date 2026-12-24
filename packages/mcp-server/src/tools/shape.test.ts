import { describe, expect, it } from "vitest";

import {
  clampLimit,
  clampOffset,
  compact,
  listResult,
  matchesQuery,
  snippet,
  truncate,
} from "./shape";

describe("clampLimit", () => {
  it.each([
    [undefined, 25],
    [0, 25],
    [-1, 25],
    [10, 10],
    [100, 100],
    [1000, 100],
  ])("clampLimit(%s) === %s", (input, expected) => {
    expect(clampLimit(input)).toBe(expected);
  });
});

describe("compact", () => {
  it("drops nulls, undefineds, empty strings and empty arrays", () => {
    expect(
      compact({ a: 1, b: null, c: undefined, d: "", e: [], f: "keep" }),
    ).toEqual({ a: 1, f: "keep" });
  });

  it("keeps false and zero, which are answers rather than absences", () => {
    expect(compact({ isPlayerCharacter: false, light: 0 })).toEqual({
      isPlayerCharacter: false,
      light: 0,
    });
  });

  it("recurses into nested objects and arrays", () => {
    expect(
      compact({ entity: { name: "Armitage", image: null, tags: [] } }),
    ).toEqual({ entity: { name: "Armitage" } });
  });

  it("leaves primitives alone", () => {
    expect(compact("text")).toBe("text");
  });
});

describe("truncate", () => {
  it("returns everything and says nothing when under the limit", () => {
    expect(truncate([1, 2, 3], 25)).toEqual({ items: [1, 2, 3] });
  });

  it("announces truncation in the payload the model reads", () => {
    // A model that cannot tell a full list from a clipped one will
    // confidently report the clipped count as the total.
    const result = truncate(
      Array.from({ length: 40 }, (_, i) => i),
      25,
    );

    expect(result.items).toHaveLength(25);
    expect(result.truncated).toMatchObject({ returned: 25, total: 40 });
    expect(result.truncated?.note).toContain("first 25 of 40");
  });

  it("does not flag a list exactly at the limit", () => {
    expect(truncate(Array.from({ length: 25 }), 25).truncated).toBeUndefined();
  });

  it("points at the next page so record 101 is reachable at all", () => {
    // `limit` caps at 100. Without an offset, everything past that was
    // unreachable except by narrowing filters until the result happened to fit.
    const result = truncate(
      Array.from({ length: 250 }, (_, i) => i),
      100,
    );

    expect(result.truncated?.nextOffset).toBe(100);
    expect(result.truncated?.note).toContain('"offset": 100');
  });

  it("takes a window from the middle and says where it is", () => {
    const result = truncate(
      Array.from({ length: 40 }, (_, i) => i),
      10,
      20,
    );

    expect(result.items).toEqual([20, 21, 22, 23, 24, 25, 26, 27, 28, 29]);
    expect(result.truncated).toMatchObject({
      returned: 10,
      total: 40,
      offset: 20,
      nextOffset: 30,
    });
  });

  it("says so on the last page rather than pointing past the end", () => {
    const result = truncate([1, 2, 3, 4, 5], 10, 3);

    expect(result.items).toEqual([4, 5]);
    expect(result.truncated?.nextOffset).toBeUndefined();
    expect(result.truncated?.note).toContain("last page");
  });
});

describe("clampOffset", () => {
  it.each([
    [undefined, 0],
    [-5, 0],
    [0, 0],
    [7, 7],
    [7.9, 7],
  ])("clampOffset(%s) === %s", (input, expected) => {
    expect(clampOffset(input)).toBe(expected);
  });
});

describe("listResult", () => {
  it("keeps an empty page as an empty list rather than dropping it", () => {
    // compact() removes empty arrays, which is right for an incidental field
    // and wrong for the one the caller asked for: a search with no matches
    // came back as `{}`, and "no results" is an answer worth being able to
    // tell apart from a malformed response.
    expect(listResult(truncate([], 25))).toEqual({ items: [] });
  });

  it("still compacts the records inside the page", () => {
    expect(listResult(truncate([{ id: "e1", description: null }], 25))).toEqual(
      {
        items: [{ id: "e1" }],
      },
    );
  });
});

describe("snippet", () => {
  it("returns nothing for an empty body", () => {
    expect(snippet(undefined, "x")).toBeUndefined();
    expect(snippet("", "x")).toBeUndefined();
  });

  it("quotes the text around the match rather than the whole body", () => {
    const body = `${"a".repeat(400)} harbour ${"b".repeat(400)}`;
    const result = snippet(body, "harbour")!;

    expect(result).toContain("harbour");
    expect(result.length).toBeLessThan(body.length);
    expect(result.startsWith("…")).toBe(true);
    expect(result.endsWith("…")).toBe(true);
  });

  it("does not mark a short body as clipped", () => {
    expect(snippet("The salt pier", "salt")).toBe("The salt pier");
  });
});

describe("matchesQuery", () => {
  it("matches everything when no query is given", () => {
    expect(matchesQuery(undefined, "anything")).toBe(true);
  });

  it("matches case-insensitively across the given fields", () => {
    expect(matchesQuery("whateley", "The Farm", "Out past Whateley land")).toBe(
      true,
    );
  });

  it("does not match when no field contains it", () => {
    expect(matchesQuery("saltmere", "The Farm", "Harrow")).toBe(false);
  });

  it("tolerates null and undefined fields", () => {
    expect(matchesQuery("x", null, undefined)).toBe(false);
  });
});
