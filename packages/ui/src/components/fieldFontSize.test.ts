/// <reference types="node" />
import { readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

// iOS Safari zooms the viewport in on focusing any form control rendered
// under 16px, and never zooms back out. In a `position: fixed` shell like
// the campaign desktop that is unrecoverable without a reload (see
// Input.module.css for the full note), so every component in this package
// that renders a focusable text field has to reach 16px on touch pointers.
//
// The rule can't be enforced with one global element selector: a bare
// `textarea`/`select` selector loses the specificity fight against each
// component's own `.textarea`/`.select` class. So it lives per component,
// and this is the drift guard — the same shape as apps/web's
// breakpoints.test.ts, which likewise asserts a CSS literal rather than
// letting the duplication rot silently.

// Dense by design on a desktop, raised to the floor under
// `@media (pointer: coarse)`.
const RAISED_ON_COARSE_POINTER = [
  "Combobox",
  "Input",
  "SearchInput",
  "Select",
  "Textarea",
];

// Already at or above the floor at every size, so there is nothing to
// raise. Still asserted below, so shrinking one for density is a decision
// someone has to make deliberately rather than a quiet regression.
const ALREADY_AT_FLOOR = ["CommandPalette"];

// Renders an <input>, but not one that can trigger the zoom: Checkbox is a
// `type="checkbox"` (no text, and excluded from Input's text-field box
// model for the same reason), FilePickerButton's is the
// `display: none` `type="file"` input useFilePicker hands it — never
// focused, never rendered — and ImageCropper's is a `type="range"` zoom
// slider, which iOS never zooms for. ImageCropper's shape picker is the
// shared `Select`, which owes the floor and already meets it there.
const NOT_A_TEXT_FIELD = ["Checkbox", "FilePickerButton", "ImageCropper"];

const TOUCH_FLOOR_PX = 16;

// fileURLToPath is handed the string, not `new URL(".", import.meta.url)`:
// under the jsdom environment `URL` is jsdom's implementation, and Node
// rejects a foreign URL instance before it ever looks at the scheme.
const componentsDir = dirname(fileURLToPath(import.meta.url));

function readModuleCss(component: string): string {
  // Strips /* ... */ so a font-size quoted inside a comment can neither
  // satisfy nor trip the assertions below.
  return readFileSync(
    join(componentsDir, component, `${component}.module.css`),
    "utf-8",
  ).replace(/\/\*[\s\S]*?\*\//g, "");
}

function fontSizesIn(css: string): number[] {
  return [...css.matchAll(/font-size:\s*(\d+(?:\.\d+)?)px/g)].map((match) =>
    Number(match[1]),
  );
}

describe("field components meet the 16px touch floor", () => {
  it.each(RAISED_ON_COARSE_POINTER)(
    "%s raises its field to the floor on coarse pointers",
    (name) => {
      const css = readModuleCss(name);
      const coarseIndex = css.indexOf("@media (pointer: coarse)");
      expect(coarseIndex).toBeGreaterThan(-1);

      // Every font-size the coarse-pointer block sets on a field. Combobox
      // also bumps its listbox rows in the same block — those are not form
      // controls, never take focus, and so don't owe the floor; the field
      // itself is the first declaration in each block.
      const raised = fontSizesIn(css.slice(coarseIndex));
      expect(raised.length).toBeGreaterThan(0);
      expect(raised[0]).toBeGreaterThanOrEqual(TOUCH_FLOOR_PX);
    },
  );

  it.each(ALREADY_AT_FLOOR)(
    "%s still declares its field at or above the floor",
    (name) => {
      const css = readModuleCss(name);
      const fieldRule = /\.input\s*\{([^}]*)\}/.exec(css);
      expect(fieldRule).not.toBeNull();

      const sizes = fontSizesIn(fieldRule![1]);
      expect(sizes).toHaveLength(1);
      expect(sizes[0]).toBeGreaterThanOrEqual(TOUCH_FLOOR_PX);
    },
  );

  it("accounts for every component in the package that renders a field", () => {
    const componentDirs = readdirSync(componentsDir, { withFileTypes: true })
      .filter((entry) => entry.isDirectory())
      .map((entry) => entry.name);

    // `input`/`textarea`/`select` as a JSX tag, i.e. a real form control
    // this package renders itself rather than a styled wrapper around one.
    const rendersField = componentDirs.filter((name) => {
      let source: string;
      try {
        // Comments are stripped so prose mentioning `<select>` can't count
        // as a rendered field. Line comments must start a line or follow
        // whitespace so a `//` inside a URL string is left alone.
        source = readFileSync(join(componentsDir, name, `${name}.tsx`), "utf-8")
          .replace(/\/\*[\s\S]*?\*\//g, "")
          .replace(/(^|\s)\/\/.*$/gm, "$1");
      } catch {
        return false;
      }
      return /<(input|textarea|select)[\s/>]/.test(source);
    });

    // A new field component has to land in one of the three lists above —
    // raised, already at the floor, or explicitly not a text field. This
    // failing is the reminder to pick one, not a reason to widen the
    // exemption list by reflex.
    expect(rendersField.sort()).toEqual(
      [
        ...RAISED_ON_COARSE_POINTER,
        ...ALREADY_AT_FLOOR,
        ...NOT_A_TEXT_FIELD,
      ].sort(),
    );
  });
});
