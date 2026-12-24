/// <reference types="node" />
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

import {
  COMPACT_ROOT_FONT_MAX_WIDTH_PX,
  MOBILE_BREAKPOINT_PX,
  MOBILE_MEDIA_QUERY,
  NARROW_PAGE_MAX_WIDTH_PX,
  PHONE_PORTRAIT_MAX_WIDTH_PX,
  TOUCH_SHELL_MAX_WIDTH_PX,
  TWO_COLUMN_LAYOUT_MIN_WIDTH_PX,
} from "./breakpoints";

// CSS custom properties can't parameterize @media preludes, so these files
// each keep their own width literal rather than reading the constant. This
// is the drift guard: if one of them is ever changed without the others, CI
// catches it instead of the breakpoints silently diverging (KAN-184).
//
// Each entry binds a stylesheet to the exact prelude fragments it must
// contain — the fragment includes min-/max- so a breakpoint can't silently
// flip direction either.
const CSS_WIDTH_LITERALS: ReadonlyArray<[string, string[]]> = [
  ["../index.css", [`max-width: ${COMPACT_ROOT_FONT_MAX_WIDTH_PX}px`]],
  [
    "../components/DesktopIcons.module.css",
    [`max-width: ${MOBILE_BREAKPOINT_PX}px`],
  ],
  [
    "../components/ExplorerWindow.module.css",
    [`max-width: ${MOBILE_BREAKPOINT_PX}px`],
  ],
  [
    "../components/TimelineWindow.module.css",
    [`max-width: ${PHONE_PORTRAIT_MAX_WIDTH_PX}px`],
  ],
  [
    "../pages/AccountPage.module.css",
    [`min-width: ${TWO_COLUMN_LAYOUT_MIN_WIDTH_PX}px`],
  ],
  [
    "../pages/AdminUsersPage.module.css",
    [
      `min-width: ${TWO_COLUMN_LAYOUT_MIN_WIDTH_PX}px`,
      `max-width: ${NARROW_PAGE_MAX_WIDTH_PX}px`,
    ],
  ],
  [
    "../pages/DashboardPage.module.css",
    [`max-width: ${NARROW_PAGE_MAX_WIDTH_PX}px`],
  ],
];

const NAMED_WIDTHS = new Set([
  MOBILE_BREAKPOINT_PX,
  TOUCH_SHELL_MAX_WIDTH_PX,
  COMPACT_ROOT_FONT_MAX_WIDTH_PX,
  TWO_COLUMN_LAYOUT_MIN_WIDTH_PX,
  NARROW_PAGE_MAX_WIDTH_PX,
  PHONE_PORTRAIT_MAX_WIDTH_PX,
]);

// fileURLToPath is handed the string, not `new URL(".", import.meta.url)`:
// under the jsdom environment `URL` is jsdom's implementation, and Node
// rejects a foreign URL instance before it ever looks at the scheme.
const hereDir = join(fileURLToPath(import.meta.url), "..");
const srcDir = join(hereDir, "..");

function stylesheetsUnderSrc(): string[] {
  return readdirSync(srcDir, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile() && entry.name.endsWith(".css"))
    .map((entry) => join(entry.parentPath, entry.name));
}

// Width literals in @media preludes only. @container queries measure an
// element, not the viewport, so their widths are not breakpoints; comments
// are stripped so a quoted query can neither satisfy nor trip anything.
function mediaWidthsIn(css: string): number[] {
  const stripped = css.replace(/\/\*[\s\S]*?\*\//g, "");
  const preludes = stripped.match(/@media[^{]*/g) ?? [];
  return preludes.flatMap((prelude) =>
    [...prelude.matchAll(/(?:min|max)-width:\s*(\d+(?:\.\d+)?)px/g)].map(
      (match) => Number(match[1]),
    ),
  );
}

describe("MOBILE_BREAKPOINT_PX", () => {
  it("matches the media query string", () => {
    expect(MOBILE_MEDIA_QUERY).toBe(
      `(max-width: ${MOBILE_BREAKPOINT_PX}px), ` +
        `(pointer: coarse) and (max-width: ${TOUCH_SHELL_MAX_WIDTH_PX}px)`,
    );
  });

  // The clauses are an OR, so the narrow-width one has to keep matching on
  // its own — a phone with a mouse attached, or a desktop browser dragged
  // narrow, is still the mobile shell. Asserted rather than assumed because
  // collapsing the two into a single `(pointer: coarse)` query is the
  // tempting simplification, and it would silently drop that case.
  it("keeps the width clause independent of the pointer clause", () => {
    const [widthClause] = MOBILE_MEDIA_QUERY.split(", ");
    expect(widthClause).toBe(`(max-width: ${MOBILE_BREAKPOINT_PX}px)`);
  });

  // The touch clause only widens the mobile shell's reach. If it were ever
  // set below the width breakpoint it would read as narrowing it, which the
  // OR makes impossible — a contradiction worth failing on rather than
  // leaving for someone to puzzle over.
  it("extends rather than narrows the width breakpoint on touch", () => {
    expect(TOUCH_SHELL_MAX_WIDTH_PX).toBeGreaterThan(MOBILE_BREAKPOINT_PX);
  });
});

describe("CSS width-query literals", () => {
  it.each(CSS_WIDTH_LITERALS)(
    "%s still contains its named breakpoint(s)",
    (relativePath, fragments) => {
      const css = readFileSync(join(hereDir, relativePath), "utf-8");
      for (const fragment of fragments) {
        expect(css).toContain(fragment);
      }
    },
  );

  // The reverse direction: no stylesheet under apps/web/src may introduce a
  // viewport width query whose value isn't one of the constants in
  // breakpoints.ts. A new breakpoint has to be named (or an existing one
  // reused) before it can ship — this is what keeps the file above the
  // single source of truth rather than a partial inventory.
  it("every @media width literal under src/ matches a named constant", () => {
    for (const file of stylesheetsUnderSrc()) {
      const widths = mediaWidthsIn(readFileSync(file, "utf-8"));
      for (const width of widths) {
        expect(
          NAMED_WIDTHS,
          `${file} queries ${width}px, which no constant in breakpoints.ts names`,
        ).toContain(width);
      }
    }
  });
});
