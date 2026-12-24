import { describe, expect, it } from "vitest";

import { isSearchableTerm, searchDataForTerm } from "./searchResults";

describe("searchDataForTerm", () => {
  const answer = (query: string) => ({
    searchCampaign: { query, totalCount: 0, groups: [] },
  });

  it("returns the answer when it is for the term being asked", () => {
    const data = answer("quicksilver");
    expect(searchDataForTerm(data, "quicksilver")).toBe(data);
  });

  // urql keeps the previous variables' data while the next query is in
  // flight; those are hits for a question nobody is asking any more.
  it("discards an answer to a previous term", () => {
    expect(searchDataForTerm(answer("quicksilve"), "quicksilver")).toBe(
      undefined,
    );
  });

  it("compares against the trimmed echo", () => {
    const data = answer(" cellar ");
    expect(searchDataForTerm(data, "cellar")).toBe(data);
  });

  it("passes undefined through", () => {
    expect(searchDataForTerm(undefined, "cellar")).toBe(undefined);
  });
});

describe("isSearchableTerm", () => {
  it("refuses terms whose only words are one letter", () => {
    expect(isSearchableTerm("a.")).toBe(false);
    expect(isSearchableTerm("a b")).toBe(false);
    expect(isSearchableTerm("!!")).toBe(false);
    expect(isSearchableTerm("")).toBe(false);
  });

  it("accepts a two-letter word, alongside others or not", () => {
    expect(isSearchableTerm("ab")).toBe(true);
    expect(isSearchableTerm("marcus a")).toBe(true);
  });
});
