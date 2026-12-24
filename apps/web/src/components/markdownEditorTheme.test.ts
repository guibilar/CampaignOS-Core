/// <reference types="node" />
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

function readCss(relativePath: string): string {
  return readFileSync(
    fileURLToPath(new URL(relativePath, import.meta.url)),
    "utf-8",
  );
}

function stripComments(css: string): string {
  return css.replace(/\/\*[\s\S]*?\*\//g, "");
}

// jsdom does no layout, so the bugs these rules fix can't be asserted by
// rendering. These are drift guards over the stylesheet text instead, in the
// same spirit as breakpoints.test.ts.
describe("markdown editor styling", () => {
  it("keeps the global inline-code rule away from code blocks", () => {
    const css = stripComments(readCss("../index.css"));

    // The markdown editor highlights the note body as <pre><code> with one
    // <span class="code-line"> per line. A global `code { display: inline-flex }`
    // turned every one of those lines into a flex item, laying the note out
    // as narrow side-by-side columns. Any `code` selector here has to exclude
    // code blocks.
    const codeSelectors = [...css.matchAll(/^\s*(code[^,{]*)[,{]/gm)].map(
      (match) => match[1].trim(),
    );

    expect(codeSelectors.length).toBeGreaterThan(0);
    for (const selector of codeSelectors) {
      expect(selector).toBe("code:not(pre code)");
    }
  });

  it("outranks the vendor's Primer colour-mode palette", () => {
    const css = readCss("./markdownEditorTheme.css");

    // @uiw/react-markdown-preview sets --color-* on
    // `.wmde-markdown-var[data-color-mode*='dark']` (specificity 0,2,0). A
    // single-class override loses to it on anything but stylesheet order.
    expect(css).toContain(".w-md-editor.wmde-markdown-var[data-color-mode] {");
    expect(css).not.toMatch(/^\.w-md-editor \{/m);
  });

  it("is imported by the note editor", () => {
    expect(readCss("./NoteFormWindow.tsx")).toContain(
      'import "./markdownEditorTheme.css"',
    );
  });
});
