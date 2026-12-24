import { describe, expect, it } from "vitest";
import { MAX_WIKI_LINK_LABEL_LENGTH } from "@campaignos/domain";
import {
  MAX_NOTE_LINKS,
  parseNoteLinks,
  hasPinnedLinks,
  pinResolvedNameLinks,
  unpinLinks,
} from "./NoteLinkParser";

describe("parseNoteLinks", () => {
  it("returns an empty array when there are no links", () => {
    expect(parseNoteLinks("Just plain text.")).toEqual([]);
  });

  it("parses a plain [[Label]] link", () => {
    expect(parseNoteLinks("Met [[Gruk the Orc]] at the tavern.")).toEqual([
      {
        label: "Gruk the Orc",
        explicitTargetType: undefined,
        explicitTargetId: undefined,
      },
    ]);
  });

  it("parses an explicit [[Label|entity:<id>]] link", () => {
    expect(parseNoteLinks("[[Gruk|entity:abc-123]]")).toEqual([
      {
        label: "Gruk",
        explicitTargetType: "entity",
        explicitTargetId: "abc-123",
      },
    ]);
  });

  it("parses an explicit [[Label|note:<id>]] link", () => {
    expect(parseNoteLinks("[[Session 0|note:xyz-789]]")).toEqual([
      {
        label: "Session 0",
        explicitTargetType: "note",
        explicitTargetId: "xyz-789",
      },
    ]);
  });

  it("parses multiple links in the same content", () => {
    const content = "Saw [[Gruk the Orc]] near [[The Rusty Anchor]].";

    expect(parseNoteLinks(content)).toEqual([
      {
        label: "Gruk the Orc",
        explicitTargetType: undefined,
        explicitTargetId: undefined,
      },
      {
        label: "The Rusty Anchor",
        explicitTargetType: undefined,
        explicitTargetId: undefined,
      },
    ]);
  });

  it("ignores a single-bracket markdown link", () => {
    expect(parseNoteLinks("[Gruk](https://example.com)")).toEqual([]);
  });

  it("trims surrounding whitespace from a well-formed label", () => {
    expect(parseNoteLinks("[[  Gruk the Orc  ]]")).toEqual([
      {
        label: "Gruk the Orc",
        explicitTargetType: undefined,
        explicitTargetId: undefined,
      },
    ]);
  });

  it("trims whitespace around an explicit target id", () => {
    expect(parseNoteLinks("[[ Gruk | entity: abc-123 ]]")).toEqual([
      {
        label: "Gruk",
        explicitTargetType: "entity",
        explicitTargetId: "abc-123",
      },
    ]);
  });

  it("skips a whitespace-only label", () => {
    expect(parseNoteLinks("[[   ]]")).toEqual([]);
  });

  it("skips an implausibly long label", () => {
    const longLabel = "x".repeat(500);
    expect(parseNoteLinks(`[[${longLabel}]]`)).toEqual([]);
  });

  // The bound now comes from @campaignos/domain, shared with the web viewer's
  // renderer so the two cannot disagree about what is a link. Pinned at the
  // boundary so a change to the shared constant shows up as a test change
  // here, in the parser that decides what gets persisted.
  it("accepts a label exactly at the shared bound and rejects one past it", () => {
    const atBound = "x".repeat(MAX_WIKI_LINK_LABEL_LENGTH);

    expect(parseNoteLinks(`[[${atBound}]]`)).toEqual([
      {
        label: atBound,
        explicitTargetType: undefined,
        explicitTargetId: undefined,
      },
    ]);
    expect(parseNoteLinks(`[[${atBound}x]]`)).toEqual([]);
  });

  it("caps the number of returned links at MAX_NOTE_LINKS", () => {
    const content = "[[Gruk]]".repeat(MAX_NOTE_LINKS + 50);
    expect(parseNoteLinks(content)).toHaveLength(MAX_NOTE_LINKS);
  });

  // One input at the largest size a note can be (Note.MAX_CONTENT_LENGTH),
  // under an absolute ceiling — the pattern WikiLinkPattern.test.ts and the
  // web renderer's test use. The regressions this guards against took seconds
  // on that input (~8s for the quadratic one); a linear scan takes single-digit
  // milliseconds. An earlier version compared timings at N and 4N instead, and
  // that ratio flaked under load: the small run took well under a millisecond,
  // so a few milliseconds of scheduler noise on the large one read as
  // super-linear. A 2000ms ceiling over a ~10ms job does not.
  const NOTE_SIZE = 100_000;
  const CEILING_MS = 2000;

  function expectLinear(build: (size: number) => string) {
    const input = build(NOTE_SIZE);
    const start = performance.now();

    expect(parseNoteLinks(input)).toEqual([]);
    expect(performance.now() - start).toBeLessThan(CEILING_MS);
  }

  it("runs in linear time on an unclosed [[ followed by a long whitespace run", () => {
    expectLinear((size) => "[[" + " ".repeat(size));
  });

  // The whitespace case above was only the exponential half. This is the
  // quadratic half: many `[[` start positions each scanning forward for a `]]`
  // that never comes. Bounding the capture classes to {1,N} keeps every start
  // O(1)-bounded; an unbounded lazy class here froze the event loop for ~8s on
  // a single 100k-char note.
  it.each([
    ["bare [", (size: number) => "[".repeat(size)],
    ["repeated [[a", (size: number) => "[[a".repeat(Math.floor(size / 3))],
    [
      "unclosed explicit target",
      (size: number) => "[[a|entity:" + "[".repeat(size),
    ],
  ])("runs in linear time on many unclosed [[ starts: %s", (_name, build) => {
    expectLinear(build);
  });
});

describe("parseNoteLinks and code", () => {
  it("skips links inside inline code and fenced blocks, as the viewer does", () => {
    const content = [
      "Use `[[Name]]` to link, like [[Gruk]].",
      "```",
      "[[Not a link]]",
      "```",
    ].join("\n");

    expect(parseNoteLinks(content).map((link) => link.label)).toEqual(["Gruk"]);
  });

  it("skips links inside quoted and list-item fences, as the viewer does", () => {
    const content = [
      "> ```",
      "> [[Quoted]]",
      "> ```",
      "",
      "- ```",
      "  [[Listed]]",
      "  ```",
      "",
      "[[Gruk]]",
    ].join("\n");

    expect(parseNoteLinks(content).map((link) => link.label)).toEqual(["Gruk"]);
  });
});

describe("pinResolvedNameLinks", () => {
  const resolve = (label: string) =>
    label === "Gruk"
      ? { kind: "entity" as const, id: "e-1" }
      : label === "Diary"
        ? { kind: "note" as const, id: "n-1" }
        : null;

  it("pins resolved name-only labels to their id, keeping the label as written", () => {
    expect(
      pinResolvedNameLinks("Met [[Gruk]], read [[ Diary ]].", resolve),
    ).toBe("Met [[Gruk|entity:e-1]], read [[ Diary |note:n-1]].");
  });

  it("leaves unresolved, already-pinned and code links alone", () => {
    const content =
      "[[Nobody]] [[Gruk|entity:other]] `[[Gruk]]`\n```\n[[Gruk]]\n```";
    expect(pinResolvedNameLinks(content, resolve)).toBe(content);
  });

  it("produces links the parser reads back as explicit ids", () => {
    const pinned = pinResolvedNameLinks("[[Gruk]]", resolve);
    expect(parseNoteLinks(pinned)).toEqual([
      {
        label: "Gruk",
        explicitTargetType: "entity",
        explicitTargetId: "e-1",
      },
    ]);
  });
});

describe("unpinLinks", () => {
  it("unpins only the pins `keep` refuses, leaving name links and code alone", () => {
    const content =
      "[[A|entity:1]] [[B| note : 2 ]] [[C]] `[[D|entity:3]]` [[ |entity:4]]";

    expect(
      unpinLinks(content, ({ kind, id }) => kind === "note" && id === "2"),
    ).toBe("[[A]] [[B| note : 2 ]] [[C]] `[[D|entity:3]]` [[ ]]");
  });
});

describe("hasPinnedLinks", () => {
  it("sees a pin outside code, including one with a blank label", () => {
    expect(hasPinnedLinks("[[ |entity:1]]")).toBe(true);
    expect(hasPinnedLinks("[[A]] `[[B|entity:1]]`")).toBe(false);
  });
});
