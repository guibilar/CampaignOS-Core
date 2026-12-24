import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

// The critical roll banner is filled with the accent gradient, which is light
// in dark mode — white text on it read at ~1.9:1. packages/ui's
// tokenContrast.test.ts already guarantees --accent-contrast clears 4.5:1 on
// every stop of each preset's --accent-grad, so the banner only has to draw
// its text in that token. This pins that it does, for every text-bearing part.
const css = readFileSync(
  join(dirname(fileURLToPath(import.meta.url)), "MobileStatusBar.module.css"),
  "utf8",
).replace(/\/\*[\s\S]*?\*\//g, "");

function declarationsFor(selector: string): string[] {
  const results: string[] = [];
  const rule = /([^{}]+)\{([^{}]*)\}/g;
  for (const match of css.matchAll(rule)) {
    const selectors = match[1]!.split(",").map((part) => part.trim());
    if (selectors.includes(selector)) {
      results.push(match[2]!);
    }
  }
  return results;
}

function lastColor(selector: string): string | undefined {
  const colors = declarationsFor(selector)
    .flatMap((body) => [...body.matchAll(/(?:^|;)\s*color:\s*([^;]+);/g)])
    .map((match) => match[1]!.trim());
  return colors.at(-1);
}

describe("critical roll banner contrast", () => {
  it.each([
    '.rollBanner[data-outcome="critical"]',
    '.rollBanner[data-outcome="critical"] svg',
    '.rollBanner[data-outcome="critical"] .rollDetail',
    '.rollBanner[data-outcome="critical"] .rollTotal',
  ])("%s draws its text in --accent-contrast", (selector) => {
    expect(lastColor(selector)).toBe("var(--accent-contrast)");
  });

  it("is declared after the shared outcome colours so it wins", () => {
    const shared = css.indexOf(".rollBanner[data-outcome] .rollTotal {");
    const critical = css.indexOf(
      '.rollBanner[data-outcome="critical"] .rollTotal {',
    );
    expect(shared).toBeGreaterThan(-1);
    expect(critical).toBeGreaterThan(shared);
  });
});
