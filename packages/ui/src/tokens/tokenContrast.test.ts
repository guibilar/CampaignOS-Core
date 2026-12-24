import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

import { THEME_PRESETS } from "./presets";

// Reads tokens.css as text and checks WCAG contrast for the pairs a preset
// controls. jsdom resolves neither custom properties nor gradients, so this
// works on the declarations themselves rather than on rendered styles.
// The jsdom environment rewrites import.meta.url, so the path is taken from
// the package root vitest runs in.
// Comments are stripped first: they mention tokens by name ("like --danger:
// --success/...") and would otherwise be read as declarations.
const css = readFileSync(
  resolve(process.cwd(), "src/tokens/tokens.css"),
  "utf8",
).replace(/\/\*[\s\S]*?\*\//g, "");

function blockFor(selector: string): Record<string, string> {
  const start = css.indexOf(`${selector} {`);
  if (start < 0) {
    throw new Error(`No block for ${selector}`);
  }
  const body = css.slice(css.indexOf("{", start) + 1, css.indexOf("}", start));
  const tokens: Record<string, string> = {};
  for (const match of body.matchAll(/(--[\w-]+):\s*([^;]+);/g)) {
    tokens[match[1]!] = match[2]!.trim();
  }
  return tokens;
}

function luminance(hex: string): number {
  const value = hex.replace("#", "");
  const [r, g, b] = [0, 2, 4].map((i) => {
    const c = parseInt(value.slice(i, i + 2), 16) / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!;
}

function contrast(a: string, b: string): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi! + 0.05) / (lo! + 0.05);
}

/** An `rgba(...)` tint laid over an opaque `#rrggbb` surface, as the eye sees it. */
function composite(color: string, under: string): string {
  const match = color.match(
    /rgba\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)\s*,\s*([\d.]+)\s*\)/,
  );
  if (!match) {
    return color;
  }
  const alpha = Number(match[4]);
  const base = under.replace("#", "");
  const channels = [1, 2, 3].map((i) => {
    const top = Number(match[i]);
    const bottom = parseInt(base.slice((i - 1) * 2, (i - 1) * 2 + 2), 16);
    return Math.round(alpha * top + (1 - alpha) * bottom);
  });
  return `#${channels.map((c) => c.toString(16).padStart(2, "0")).join("")}`;
}

function gradientStops(gradient: string): string[] {
  return [...gradient.matchAll(/#[0-9a-fA-F]{6}/g)].map((match) => match[0]);
}

// Every preset, in each of the three places its palette is declared: the
// light block, the system-dark block and the explicit-dark block. A preset
// block only overrides the accent family, so the neutral tokens it is read
// against come from the matching base block.
const PRESET_KEYS = THEME_PRESETS.map((preset) => preset.key);

type Mode = "light" | "auto-dark" | "dark";

const BASE_SELECTOR: Record<Mode, string> = {
  light: ":root",
  "auto-dark": "  :root:not([data-theme])",
  dark: '[data-theme="dark"]',
};

function presetSelector(key: string, mode: Mode): string | null {
  if (key === "default") {
    return null;
  }
  switch (mode) {
    case "light":
      return `[data-preset="${key}"]`;
    case "auto-dark":
      return `  :root:not([data-theme])[data-preset="${key}"]`;
    case "dark":
      return `[data-theme="dark"][data-preset="${key}"]`;
  }
}

function resolvedTokens(key: string, mode: Mode): Record<string, string> {
  const base = blockFor(BASE_SELECTOR[mode]);
  const selector = presetSelector(key, mode);
  return selector ? { ...base, ...blockFor(selector) } : base;
}

const ALL_CASES = PRESET_KEYS.flatMap((key) =>
  (["light", "auto-dark", "dark"] as const).map((mode) => [key, mode] as const),
);

const MODES = (key: string) => [
  `[data-preset="${key}"]`,
  `  :root:not([data-theme])[data-preset="${key}"]`,
  `[data-theme="dark"][data-preset="${key}"]`,
];

describe("preset token contrast", () => {
  it.each(ALL_CASES)(
    "%s (%s): the accent label clears 4.5:1 on the accent and across its gradient",
    (key, mode) => {
      const tokens = resolvedTokens(key, mode);
      const label = tokens["--accent-contrast"]!;
      const fills = [
        tokens["--accent"]!,
        ...gradientStops(tokens["--accent-grad"]!),
      ];
      for (const fill of fills) {
        expect(
          contrast(label, fill),
          `${label} on ${fill}`,
        ).toBeGreaterThanOrEqual(4.5);
      }
    },
  );

  // --accent is also text: links, the text Button variant, the active tab.
  it.each(ALL_CASES)(
    "%s (%s): accent text and muted text clear 4.5:1 on the page and surface",
    (key, mode) => {
      const tokens = resolvedTokens(key, mode);
      for (const text of ["--accent", "--text-muted"]) {
        for (const surface of ["--bg", "--surface"]) {
          expect(
            contrast(tokens[text]!, tokens[surface]!),
            `${text} ${tokens[text]} on ${surface} ${tokens[surface]}`,
          ).toBeGreaterThanOrEqual(4.5);
        }
      }
    },
  );

  // Text colours used on tinted or raised backgrounds: an error under a
  // field, a danger/success/warning badge on its own tint, the checked row of
  // a menu on --accent-bg, accent and muted text on --surface-2. Each tint is
  // checked laid over every surface a component can sit on.
  const TINTED_PAIRS: Array<[string, string[]]> = [
    ["--danger", ["--bg", "--surface", "--surface-2", "--danger-bg"]],
    ["--accent", ["--surface-2", "--accent-bg"]],
    ["--success", ["--bg", "--surface", "--surface-2", "--success-bg"]],
    ["--warning", ["--bg", "--surface", "--surface-2", "--warning-bg"]],
    ["--text-muted", ["--surface-2"]],
  ];

  it.each(ALL_CASES)(
    "%s (%s): status, accent and muted text clear 4.5:1 on tints and --surface-2",
    (key, mode) => {
      const tokens = resolvedTokens(key, mode);
      for (const [text, backgrounds] of TINTED_PAIRS) {
        for (const background of backgrounds) {
          for (const under of ["--bg", "--surface", "--surface-2"]) {
            const fill = composite(tokens[background]!, tokens[under]!);
            expect(
              contrast(tokens[text]!, fill),
              `${text} ${tokens[text]} on ${background} over ${under}`,
            ).toBeGreaterThanOrEqual(4.5);
          }
        }
      }
    },
  );

  it("keeps the solid status fills readable under white text", () => {
    const root = blockFor(":root");
    for (const fill of [
      "--danger-solid",
      "--success-solid",
      "--warning-solid",
    ]) {
      expect(
        contrast(root["--status-contrast"]!, root[fill]!),
        fill,
      ).toBeGreaterThanOrEqual(4.5);
    }
  });

  it("keeps the light base block and the explicit light block identical", () => {
    const root = blockFor(":root");
    const light = blockFor('[data-theme="light"]');
    for (const name of [
      "--accent",
      "--accent-contrast",
      "--accent-grad",
      "--text-muted",
      "--bg",
      "--surface",
    ]) {
      expect(light[name], name).toBe(root[name]);
    }
  });

  it.each(MODES("midnight").slice(1))(
    "%s: Midnight's text tokens clear 4.5:1 on its own surfaces",
    (selector) => {
      const tokens = blockFor(selector);
      for (const text of ["--text", "--text-h", "--text-muted", "--accent"]) {
        for (const surface of ["--bg", "--surface", "--surface-2"]) {
          expect(
            contrast(tokens[text]!, tokens[surface]!),
            `${text} on ${surface}`,
          ).toBeGreaterThanOrEqual(4.5);
        }
      }
    },
  );

  it("gives Midnight its own palette and swatch, not the default's", () => {
    const base = blockFor(":root");
    const midnight = blockFor('[data-preset="midnight"]');
    expect(midnight["--accent"]).not.toBe(base["--accent"]);
    const swatches = THEME_PRESETS.map((preset) => preset.swatch);
    expect(new Set(swatches).size).toBe(swatches.length);
  });
});
