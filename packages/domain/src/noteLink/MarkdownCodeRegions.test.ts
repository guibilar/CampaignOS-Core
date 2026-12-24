import { describe, expect, it } from "vitest";

import { splitMarkdownCodeRegions } from "./MarkdownCodeRegions";

function codeText(content: string): string[] {
  return splitMarkdownCodeRegions(content)
    .filter((segment) => segment.code)
    .map((segment) => segment.text);
}

function proseText(content: string): string {
  return splitMarkdownCodeRegions(content)
    .filter((segment) => !segment.code)
    .map((segment) => segment.text)
    .join("");
}

describe("splitMarkdownCodeRegions", () => {
  it("round-trips the content unchanged", () => {
    const content = "a `b` c\n> ```\n> [[x]]\n> ```\n- ```\n  [[y]]\n  ```\nz";
    expect(
      splitMarkdownCodeRegions(content)
        .map((segment) => segment.text)
        .join(""),
    ).toBe(content);
  });

  it("treats a top-level fence as code", () => {
    expect(codeText("```\n[[x]]\n```\nafter [[y]]")).toEqual([
      "```\n[[x]]\n```\n",
    ]);
  });

  it("treats a fence inside a blockquote as code", () => {
    const content = "> ```\n> [[Hidden]]\n> ```\n\n[[Shown]]";
    expect(codeText(content)).toEqual(["> ```\n> [[Hidden]]\n> ```\n"]);
    expect(proseText(content)).toContain("[[Shown]]");
    expect(proseText(content)).not.toContain("[[Hidden]]");
  });

  it("treats a fence inside a nested blockquote as code", () => {
    expect(proseText("> > ~~~\n> > [[Hidden]]\n> > ~~~\n")).not.toContain(
      "[[Hidden]]",
    );
  });

  it("ends a quoted fence where the blockquote ends", () => {
    const content = "> ```\n> [[Hidden]]\n\n[[Shown]]\n";
    expect(proseText(content)).toContain("[[Shown]]");
    expect(proseText(content)).not.toContain("[[Hidden]]");
  });

  it("treats a fence opening a list item as code", () => {
    const content = "- ```\n  [[Hidden]]\n  ```\n- [[Shown]]\n";
    expect(proseText(content)).not.toContain("[[Hidden]]");
    expect(proseText(content)).toContain("[[Shown]]");
  });

  it("treats a list-indented continuation fence as code", () => {
    const content = "1. Step\n\n    ```\n    [[Hidden]]\n    ```\n\n[[Shown]]";
    expect(proseText(content)).not.toContain("[[Hidden]]");
    expect(proseText(content)).toContain("[[Shown]]");
  });

  it("ends a list-item fence at a line out-dented past the item", () => {
    const content = "- ```\n  [[Hidden]]\n[[Shown]]\n";
    expect(proseText(content)).toContain("[[Shown]]");
    expect(proseText(content)).not.toContain("[[Hidden]]");
  });

  it("does not read a backtick run with a backtick in its info string as a fence", () => {
    const content = "```a``` [[Shown]]\n[[Also]]";
    expect(proseText(content)).toContain("[[Also]]");
  });

  it("still finds inline code spans", () => {
    expect(codeText("see `[[x]]` and [[y]]")).toEqual(["`[[x]]`"]);
  });
  it("does not open a fence on a tab-indented paragraph continuation", () => {
    const content = "Intro\n\t```\n\tcode\n\n[[A]] and [[B]]";
    expect(proseText(content)).toContain("[[A]]");
    expect(proseText(content)).toContain("[[B]]");
  });

  it("ends a tab-indented list-item fence at an out-dented line", () => {
    const content = "- a\n\t```\n\tx\n[[A]]";
    expect(proseText(content)).toContain("[[A]]");
  });

  it("does not open a fence indented four columns under a paragraph", () => {
    const content = "Text\n    ```\n [[A]]";
    expect(proseText(content)).toContain("[[A]]");
  });

  it("treats only the indented lines of indented code as code", () => {
    const content = "\t```\n[[A]]";
    expect(codeText(content)).toEqual(["\t```\n"]);
    expect(proseText(content)).toContain("[[A]]");
  });

  it("keeps a quoted fence's closing marker out of an unquoted fence", () => {
    expect(codeText("```\n> ```\n[[A]]")).toEqual(["```\n> ```\n[[A]]"]);
  });

  it("does not pair inline backticks across two blocks", () => {
    const content = "text\n    ```\n> [[A]]\n    ```\nmore";
    expect(proseText(content)).toContain("[[A]]");
  });
});
