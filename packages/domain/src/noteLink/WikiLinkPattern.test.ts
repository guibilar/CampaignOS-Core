import { describe, expect, it } from "vitest";

import {
  createWikiLinkPattern,
  MAX_WIKI_LINK_LABEL_LENGTH,
} from "./WikiLinkPattern";

function matches(content: string) {
  return [...content.matchAll(createWikiLinkPattern())].map((match) => ({
    label: match[1],
    kind: match[2],
    id: match[3],
  }));
}

describe("createWikiLinkPattern", () => {
  it("matches a plain [[Label]]", () => {
    expect(matches("Met [[Gruk the Orc]] here.")).toEqual([
      { label: "Gruk the Orc", kind: undefined, id: undefined },
    ]);
  });

  it("matches an explicit entity/note target", () => {
    expect(matches("[[Gruk|entity:abc-123]] [[Recap|note:xyz]]")).toEqual([
      { label: "Gruk", kind: "entity", id: "abc-123" },
      { label: "Recap", kind: "note", id: "xyz" },
    ]);
  });

  it("captures surrounding whitespace rather than consuming it", () => {
    // Trimming is the caller's job — folding it into the pattern with
    // overlapping `\s*` groups is what made an earlier revision exponential.
    expect(matches("[[  Gruk  ]]")).toEqual([
      { label: "  Gruk  ", kind: undefined, id: undefined },
    ]);
  });

  it("returns a fresh instance so callers never share lastIndex", () => {
    const a = createWikiLinkPattern();
    const b = createWikiLinkPattern();

    expect(a).not.toBe(b);
    a.exec("[[Gruk]]");
    expect(a.lastIndex).toBeGreaterThan(0);
    expect(b.lastIndex).toBe(0);
  });

  it("does not match a label longer than the bound", () => {
    const tooLong = "x".repeat(MAX_WIKI_LINK_LABEL_LENGTH + 1);
    expect(matches(`[[${tooLong}]]`)).toEqual([]);
  });

  // The bounds exist for this: without them `[[` starts a scan to end-of-input
  // at every position, which is quadratic. A note may be 100k characters
  // (Note.MAX_CONTENT_LENGTH), and both the API's parser and the browser's
  // renderer run this on that input.
  it("scans a 100k-char pathological input in linear time", () => {
    const cases = [
      "[".repeat(100_000),
      "[[a".repeat(33_333),
      "[[a|entity:" + "[".repeat(99_989),
      "[[" + " ".repeat(99_998),
    ];

    for (const malicious of cases) {
      const start = performance.now();
      expect(matches(malicious)).toEqual([]);
      // Deliberately loose: these run in single-digit milliseconds, but the
      // bound has to survive a loaded CI worker, and the regression it catches
      // is seconds-to-tens-of-seconds, not milliseconds.
      expect(performance.now() - start).toBeLessThan(2000);
    }
  });
});
