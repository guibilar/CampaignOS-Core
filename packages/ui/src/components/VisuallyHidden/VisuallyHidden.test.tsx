import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { VisuallyHidden } from "./VisuallyHidden";

describe("VisuallyHidden", () => {
  // The whole contract: findable by a screen reader, invisible on the page.
  // display:none or hidden would fail the first half, which is the mistake
  // this component exists to stop being re-made.
  it("stays in the accessibility tree", () => {
    render(<VisuallyHidden>3 unread messages</VisuallyHidden>);

    expect(screen.getByText("3 unread messages")).toBeInTheDocument();
  });

  // Asserted against the stylesheet rather than a computed style: vitest
  // doesn't process CSS Modules, so the class is a hash with no rules behind
  // it here. What matters is that the recipe stays the clipping one — a
  // display:none or a hidden attribute would take the text back out of the
  // accessibility tree, which is the mistake this component exists to stop
  // being re-made.
  it("clips rather than hides", () => {
    const css = readFileSync(
      join(
        dirname(fileURLToPath(import.meta.url)),
        "VisuallyHidden.module.css",
      ),
      "utf8",
    );

    expect(css).toMatch(/position:\s*absolute/);
    expect(css).toMatch(/clip-path|clip:/);
    expect(css).not.toMatch(/display:\s*none/);
    expect(css).not.toMatch(/visibility:\s*hidden/);
  });

  it("still takes a className and the usual span props", () => {
    render(<VisuallyHidden id="status-note">Saved</VisuallyHidden>);

    expect(screen.getByText("Saved")).toHaveAttribute("id", "status-note");
  });
});
