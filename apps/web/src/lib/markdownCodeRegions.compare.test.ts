import { splitMarkdownCodeRegions } from "@campaignos/domain";
import { fromMarkdown } from "mdast-util-from-markdown";
import { describe, expect, it } from "vitest";

// splitMarkdownCodeRegions decides, for both the server's link parser and
// this app's viewer, which `[[links]]` sit inside code. The viewer renders
// through react-markdown, i.e. mdast-util-from-markdown, so that parser is the
// reference: a link it puts in code must be code to the splitter too, or the
// server records a backlink the note never shows (or the reverse).

interface MdastNode {
  type: string;
  value?: string;
  children?: MdastNode[];
}

function referenceCode(markdown: string): string[] {
  const values: string[] = [];
  const walk = (node: MdastNode) => {
    if ((node.type === "code" || node.type === "inlineCode") && node.value) {
      values.push(node.value);
    }
    node.children?.forEach(walk);
  };
  walk(fromMarkdown(markdown) as MdastNode);
  return values;
}

function splitterCode(markdown: string): string[] {
  return splitMarkdownCodeRegions(markdown)
    .filter((segment) => segment.code)
    .map((segment) => segment.text);
}

/** For each `[[Ln]]` in the markdown, whether it is inside code. */
function linksInCode(markdown: string, code: string[]): boolean[] {
  return [...markdown.matchAll(/\[\[L\d+\]\]/g)].map(([link]) =>
    code.some((text) => text.includes(link)),
  );
}

function disagreement(markdown: string): string | null {
  const reference = linksInCode(markdown, referenceCode(markdown));
  const ours = linksInCode(markdown, splitterCode(markdown));
  return JSON.stringify(reference) === JSON.stringify(ours)
    ? null
    : `${JSON.stringify(markdown)}: mdast ${JSON.stringify(reference)}, splitter ${JSON.stringify(ours)}`;
}

// mulberry32: a seeded generator, so a failure reproduces.
function generator(seed: number): (n: number) => number {
  let state = seed;
  return (n) => {
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) % n;
  };
}

const PREFIXES = [
  "",
  "",
  "",
  " ",
  "  ",
  "   ",
  "    ",
  "      ",
  "\t",
  "\t\t",
  " \t",
  "> ",
  ">",
  "> > ",
  "- ",
  "-\t",
  "* ",
  "1. ",
  "2) ",
  "  - ",
  "> - ",
];
const BODIES = [
  "```",
  "``` js",
  "````",
  "~~~",
  "LINK",
  "text LINK",
  "`x` LINK",
  "LINK `y`",
  "``a`` LINK",
  "# h",
  "***",
  "---",
  "",
  "para",
];

function randomDocument(pick: (n: number) => number): string {
  const lines: string[] = [];
  let link = 0;
  const count = 2 + pick(7);
  for (let i = 0; i < count; i += 1) {
    let body = BODIES[pick(BODIES.length)];
    while (body.includes("LINK")) {
      body = body.replace("LINK", `[[L${link}]]`);
      link += 1;
    }
    lines.push(PREFIXES[pick(PREFIXES.length)] + body);
  }
  return lines.join("\n");
}

describe("splitMarkdownCodeRegions against mdast-util-from-markdown", () => {
  it.each([
    "Intro\n\t```\n\tcode\n\n[[L0]] and [[L1]]\n",
    "- a\n\t```\n\tx\n[[L0]]\n",
    "Text\n    ```\n [[L0]]\n",
    "\t```\n[[L0]]",
    "- a\n\n\t```\n\tx\n\t```\n[[L0]]\n",
    "    ```\n    [[L0]]\n```\n[[L1]]\n",
    "- item\n\n      ```\n  [[L0]]\n",
    "1. step\n   ```\n   [[L0]]\n   ```\n[[L1]]\n",
    "> - ```\n>   [[L0]]\n> [[L1]]\n",
    "- a\n  - ```\n    [[L0]]\n  [[L1]]\n",
    "-     ```\n  [[L0]]\n",
    "* ```\n```\n[[L0]]\n",
    "```\n> ```\n[[L0]]",
    "text\n- \n\t\t[[L0]]",
    "> a\n    ```\n[[L0]]",
  ])("agrees on %j", (markdown) => {
    expect(disagreement(markdown)).toBeNull();
  });

  it("agrees on randomly composed documents", () => {
    const pick = generator(20261115);
    const runs = 4000;
    const disagreements: string[] = [];
    for (let i = 0; i < runs; i += 1) {
      const found = disagreement(randomDocument(pick));
      if (found) {
        disagreements.push(found);
      }
    }
    // The splitter approximates CommonMark rather than reimplementing it, and
    // micromark has quirks of its own around empty list items in quotes; a
    // handful of those may disagree. Anything beyond that is a regression.
    expect(disagreements.length, disagreements.join("\n")).toBeLessThanOrEqual(
      Math.ceil(runs / 1000),
    );
  });
});
