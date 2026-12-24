import { describe, expect, it } from "vitest";

import {
  notePreview,
  parseWikiLinkHref,
  stripWikiLinks,
  toMarkdownWithWikiLinks,
  wikiLinkFor,
} from "./noteLinks";

const TARGETS = {
  entities: [
    { id: "e-1", name: "Carlos Mendoza" },
    { id: "e-2", name: "Downtown" },
  ],
  notes: [{ id: "n-1", title: "Session 1 recap" }],
};

describe("toMarkdownWithWikiLinks", () => {
  it("links a bare label to a same-named entity", () => {
    expect(toMarkdownWithWikiLinks("Met [[Carlos Mendoza]].", TARGETS)).toBe(
      "Met [Carlos Mendoza](#sf-link:entity:e-1).",
    );
  });

  it("falls back to a note title when no entity matches", () => {
    expect(toMarkdownWithWikiLinks("See [[Session 1 recap]]", TARGETS)).toBe(
      "See [Session 1 recap](#sf-link:note:n-1)",
    );
  });

  it("leaves a title shared by two notes unresolved, as the server does", () => {
    const targets = {
      entities: [],
      notes: [
        { id: "n-1", title: "Handout" },
        { id: "n-2", title: "Handout" },
      ],
    };

    expect(toMarkdownWithWikiLinks("See [[Handout]]", targets)).toBe(
      "See [Handout](#sf-link:unresolved)",
    );
  });

  it("honours an explicit entity id over the label", () => {
    expect(toMarkdownWithWikiLinks("[[The regent|entity:e-1]]", TARGETS)).toBe(
      "[The regent](#sf-link:entity:e-1)",
    );
  });

  it("renders an unknown reference as an unresolved link rather than dropping it", () => {
    expect(toMarkdownWithWikiLinks("[[Nobody]]", TARGETS)).toBe(
      "[Nobody](#sf-link:unresolved)",
    );
  });

  it("treats an explicit id the API did not resolve as unresolved", () => {
    expect(toMarkdownWithWikiLinks("[[Ghost|entity:e-99]]", TARGETS)).toBe(
      "[Ghost](#sf-link:unresolved)",
    );
  });

  it("rewrites every reference in the content", () => {
    expect(
      toMarkdownWithWikiLinks(
        "[[Carlos Mendoza]] met at [[Downtown]]",
        TARGETS,
      ),
    ).toBe(
      "[Carlos Mendoza](#sf-link:entity:e-1) met at [Downtown](#sf-link:entity:e-2)",
    );
  });

  it("tolerates surrounding whitespace inside the brackets", () => {
    expect(toMarkdownWithWikiLinks("[[  Downtown  ]]", TARGETS)).toBe(
      "[Downtown](#sf-link:entity:e-2)",
    );
  });

  it("escapes brackets in the label so the link text can't break the markdown", () => {
    const targets = { entities: [{ id: "e-3", name: "a\\b" }], notes: [] };
    expect(toMarkdownWithWikiLinks("[[a\\b]]", targets)).toBe(
      "[a\\\\b](#sf-link:entity:e-3)",
    );
  });

  it("leaves ordinary markdown links alone", () => {
    expect(
      toMarkdownWithWikiLinks("[docs](https://example.com)", TARGETS),
    ).toBe("[docs](https://example.com)");
  });

  it("tolerates whitespace around an explicit target id", () => {
    expect(
      toMarkdownWithWikiLinks("[[ The regent | entity: e-1 ]]", TARGETS),
    ).toBe("[The regent](#sf-link:entity:e-1)");
  });

  // Both of these are matches the API's parseNoteLinks skips, so no NoteLink
  // row exists for them — rendering a link here would show the reader
  // something the server never acknowledged.
  it("leaves a whitespace-only reference as written", () => {
    expect(toMarkdownWithWikiLinks("[[   ]]", TARGETS)).toBe("[[   ]]");
  });

  it("leaves a reference with an implausibly long label as written", () => {
    const longLabel = "x".repeat(500);
    expect(toMarkdownWithWikiLinks(`[[${longLabel}]]`, TARGETS)).toBe(
      `[[${longLabel}]]`,
    );
  });
});

// This module runs on *read*, in the browser, for content any campaign member
// can write. Before the pattern moved to @campaignos/domain this file kept its
// own unbounded copy, and the input below cost ~29s of frozen main thread per
// viewer — a stored denial of service against everyone in the campaign, not
// just its author. 100k is exactly Note.MAX_CONTENT_LENGTH, i.e. the largest
// note the API will accept.
describe("toMarkdownWithWikiLinks code regions", () => {
  // Inside code the rewritten `[Label](#sf-link:…)` is not a link — the reader
  // saw the generated markdown verbatim instead of what the author wrote.
  it("leaves a wiki link inside an inline code span as written", () => {
    expect(
      toMarkdownWithWikiLinks("Use `[[Downtown]]` to link it.", TARGETS),
    ).toBe("Use `[[Downtown]]` to link it.");
  });

  it("leaves a wiki link inside a fenced block as written", () => {
    const content = "Syntax:\n\n```\n[[Downtown]]\n```\n\nThen [[Downtown]].";
    expect(toMarkdownWithWikiLinks(content, TARGETS)).toBe(
      "Syntax:\n\n```\n[[Downtown]]\n```\n\nThen [Downtown](#sf-link:entity:e-2).",
    );
  });

  it("leaves a wiki link inside a quoted or list-item fence as written", () => {
    const content =
      "> ```\n> [[Downtown]]\n> ```\n\n- ```\n  [[Downtown]]\n  ```\n\n[[Downtown]]";
    expect(toMarkdownWithWikiLinks(content, TARGETS)).toBe(
      "> ```\n> [[Downtown]]\n> ```\n\n- ```\n  [[Downtown]]\n  ```\n\n[Downtown](#sf-link:entity:e-2)",
    );
  });

  it("matches a code span only by a backtick run of the same length", () => {
    expect(toMarkdownWithWikiLinks("``a ` [[Downtown]] ``", TARGETS)).toBe(
      "``a ` [[Downtown]] ``",
    );
  });

  it("treats an unmatched backtick as text, still linking after it", () => {
    expect(toMarkdownWithWikiLinks("It`s [[Downtown]].", TARGETS)).toBe(
      "It`s [Downtown](#sf-link:entity:e-2).",
    );
  });

  it("doesn't let a code span cross a blank line", () => {
    expect(toMarkdownWithWikiLinks("a ` b\n\n[[Downtown]] `", TARGETS)).toBe(
      "a ` b\n\n[Downtown](#sf-link:entity:e-2) `",
    );
  });

  it("splits a 100k-char note full of backticks quickly", () => {
    const content = "`a".repeat(50_000);
    const start = performance.now();
    toMarkdownWithWikiLinks(content, TARGETS);
    expect(performance.now() - start).toBeLessThan(2000);
  });
});

describe("toMarkdownWithWikiLinks ReDoS resistance", () => {
  const MAX_NOTE_CONTENT_LENGTH = 100_000;

  it.each([
    ["unclosed brackets", "[".repeat(MAX_NOTE_CONTENT_LENGTH)],
    ["repeated [[ starts", "[[a".repeat(MAX_NOTE_CONTENT_LENGTH / 3)],
    [
      "an explicit target that never closes",
      "[[a|entity:" + "[".repeat(MAX_NOTE_CONTENT_LENGTH - 11),
    ],
    ["a long whitespace run", "[[" + " ".repeat(MAX_NOTE_CONTENT_LENGTH - 2)],
  ])("rewrites a 100k-char note of %s quickly", (_name, content) => {
    const start = performance.now();
    expect(toMarkdownWithWikiLinks(content, TARGETS)).toBe(content);
    // Generous on purpose. These inputs take single-digit milliseconds when
    // the file runs alone, but this is the whole-suite budget on a shared
    // runner with every worker busy (the same pressure that forced the raised
    // testTimeout in vite.config.ts), and a tight bound here would flake for
    // reasons unrelated to the pattern. The regression it guards is three
    // orders of magnitude away — the unbounded version took ~29,000ms on the
    // first case — so a two-second ceiling still catches it unambiguously.
    expect(performance.now() - start).toBeLessThan(2000);
  });
});

describe("notePreview", () => {
  it("reduces links to their labels and collapses whitespace", () => {
    expect(
      notePreview("Met [[ Carlos Mendoza |entity:e-1]] at\n\n [[Downtown]]."),
    ).toBe("Met Carlos Mendoza at Downtown.");
  });

  it("leaves links inside code untouched", () => {
    expect(stripWikiLinks("see `[[Downtown]]`")).toBe("see `[[Downtown]]`");
  });

  it("cuts long notes at 180 characters", () => {
    const preview = notePreview("word ".repeat(100));
    expect(preview.endsWith("…")).toBe(true);
    expect(preview.length).toBe(181);
  });

  it.each([
    ["a long whitespace run", "[[" + " ".repeat(10_000)],
    ["a 100k whitespace run", "[[" + " ".repeat(99_998)],
    ["repeated [[ starts", "[[a ".repeat(25_000)],
  ])("previews a note of %s quickly", (_name, content) => {
    const start = performance.now();
    notePreview(content);
    // Generous for a shared runner; the unbounded regex this replaced took
    // 17.7s on the first case.
    expect(performance.now() - start).toBeLessThan(2000);
  });
});

describe("parseWikiLinkHref", () => {
  it("reads back entity and note hrefs", () => {
    expect(parseWikiLinkHref("#sf-link:entity:e-1")).toEqual({
      kind: "entity",
      id: "e-1",
    });
    expect(parseWikiLinkHref("#sf-link:note:n-1")).toEqual({
      kind: "note",
      id: "n-1",
    });
  });

  it("reads back an unresolved href", () => {
    expect(parseWikiLinkHref("#sf-link:unresolved")).toEqual({
      kind: "unresolved",
    });
  });

  it("returns null for a wiki href with no separator or no id", () => {
    expect(parseWikiLinkHref("#sf-link:notes")).toBeNull();
    expect(parseWikiLinkHref("#sf-link:note:")).toBeNull();
  });

  it("returns null for hrefs it does not own", () => {
    expect(parseWikiLinkHref("https://example.com")).toBeNull();
    expect(parseWikiLinkHref("#section")).toBeNull();
  });
});

describe("wikiLinkFor", () => {
  it("pins the target id so the link survives a rename", () => {
    expect(wikiLinkFor("entity", "Carlos Mendoza", "e-1")).toBe(
      "[[Carlos Mendoza|entity:e-1]]",
    );
  });

  // The shared pattern accepts no `]` or `|` in a label and nothing past
  // MAX_WIKI_LINK_LABEL_LENGTH; a raw name with either produced a link the
  // server never parsed.
  it("makes a label with brackets or pipes parseable", () => {
    const link = wikiLinkFor("note", "Session 3 [recap]", "n-3");
    expect(link).toBe("[[Session 3 (recap)|note:n-3]]");
    expect(
      toMarkdownWithWikiLinks(link, {
        entities: [],
        notes: [{ id: "n-3", title: "Session 3 [recap]" }],
      }),
    ).toBe("[Session 3 (recap)](#sf-link:note:n-3)");
    expect(wikiLinkFor("entity", "Ally | Enemy", "e-9")).toBe(
      "[[Ally / Enemy|entity:e-9]]",
    );
  });

  it("truncates a label longer than the pattern accepts", () => {
    const link = wikiLinkFor("entity", "x".repeat(255), "e-1");
    expect(link).toBe(`[[${"x".repeat(200)}|entity:e-1]]`);
    expect(toMarkdownWithWikiLinks(link, TARGETS)).toBe(
      `[${"x".repeat(200)}](#sf-link:entity:e-1)`,
    );
  });
});
