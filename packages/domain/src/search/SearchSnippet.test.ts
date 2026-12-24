import { describe, expect, it } from "vitest";

import {
  parseSearchSnippet,
  searchSnippetText,
  SNIPPET_MATCH_END,
  SNIPPET_MATCH_START,
} from "./SearchSnippet";

const START = SNIPPET_MATCH_START;
const END = SNIPPET_MATCH_END;

describe("parseSearchSnippet", () => {
  it("splits a marked run out of surrounding text", () => {
    expect(parseSearchSnippet(`the ${START}innkeeper${END} nodded`)).toEqual([
      { text: "the ", matched: false },
      { text: "innkeeper", matched: true },
      { text: " nodded", matched: false },
    ]);
  });

  it("returns one plain segment when nothing matched", () => {
    expect(parseSearchSnippet("no markers here")).toEqual([
      { text: "no markers here", matched: false },
    ]);
  });

  it("returns nothing for an empty headline", () => {
    expect(parseSearchSnippet("")).toEqual([]);
  });

  it("emits no empty segment when the snippet opens on a match", () => {
    expect(parseSearchSnippet(`${START}Marcus${END} left`)).toEqual([
      { text: "Marcus", matched: true },
      { text: " left", matched: false },
    ]);
  });

  it("emits no empty segment when the snippet closes on a match", () => {
    expect(parseSearchSnippet(`met ${START}Marcus${END}`)).toEqual([
      { text: "met ", matched: false },
      { text: "Marcus", matched: true },
    ]);
  });

  it("handles several matches in one snippet", () => {
    expect(
      parseSearchSnippet(`${START}a${END} and ${START}b${END} and c`),
    ).toEqual([
      { text: "a", matched: true },
      { text: " and ", matched: false },
      { text: "b", matched: true },
      { text: " and c", matched: false },
    ]);
  });

  it("keeps the tail as plain text when a marker is never closed", () => {
    // ts_headline truncates to MaxWords, which can cut between StartSel and
    // StopSel. The excerpt is still the thing worth showing; only the
    // highlight is lost.
    expect(parseSearchSnippet(`the ${START}innkee`)).toEqual([
      { text: "the ", matched: false },
      { text: "innkee", matched: false },
    ]);
  });

  it("never yields a segment containing a marker", () => {
    const segments = parseSearchSnippet(
      `${START}a${END}${START}b${END}${START}c`,
    );

    for (const segment of segments) {
      expect(segment.text).not.toContain(START);
      expect(segment.text).not.toContain(END);
    }
  });
});

describe("searchSnippetText", () => {
  it("rejoins segments into the plain excerpt", () => {
    const segments = parseSearchSnippet(`the ${START}innkeeper${END} nodded`);

    expect(searchSnippetText(segments)).toBe("the innkeeper nodded");
  });

  it("is empty for an empty snippet", () => {
    expect(searchSnippetText([])).toBe("");
  });
});
