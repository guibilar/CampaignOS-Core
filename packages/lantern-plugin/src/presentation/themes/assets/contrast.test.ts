import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

import { LANTERN_THEMES } from "../index";

// The themes are full palettes, not an accent swap, so the contrast
// rules packages/ui holds its own presets to (tokenContrast.test.ts) have to
// be held here too: nothing in core can read a plugin's stylesheet. Reads the
// CSS as text — jsdom resolves neither custom properties nor gradients — and
// checks the declarations themselves. The helpers are duplicated rather than
// imported, because core test code is not part of any package's public
// surface.

const AA = 4.5;

function stylesheet(key: string): string {
  const folder = key.replace(/^lantern-/, "");
  return readFileSync(
    resolve(
      process.cwd(),
      `src/presentation/themes/assets/${folder}/style.css`,
    ),
    "utf8",
  );
}

function blockFor(css: string, selector: string): Record<string, string> {
  const start = css.indexOf(`${selector} {`);
  if (start < 0) {
    throw new Error(`No block for ${selector}`);
  }
  const open = css.indexOf("{", start);
  const body = css.slice(open + 1, findClose(css, open));
  const tokens: Record<string, string> = {};
  for (const match of body.matchAll(/(--[\w-]+):\s*([^;]+);/g)) {
    tokens[match[1]!] = match[2]!.replace(/\s+/g, " ").trim();
  }
  return tokens;
}

function findClose(css: string, open: number): number {
  let depth = 0;
  for (let i = open; i < css.length; i += 1) {
    if (css[i] === "{") depth += 1;
    if (css[i] === "}") {
      depth -= 1;
      if (depth === 0) return i;
    }
  }
  throw new Error("Unclosed block");
}

type Rgb = [number, number, number];

function parseHex(hex: string): Rgb {
  const value = hex.replace("#", "");
  return [0, 2, 4].map((i) => parseInt(value.slice(i, i + 2), 16)) as Rgb;
}

function parseRgba(value: string): { rgb: Rgb; alpha: number } {
  const match = value.match(
    /rgba\(\s*(\d+),\s*(\d+),\s*(\d+),\s*([\d.]+)\s*\)/,
  );
  if (!match) {
    throw new Error(`Not an rgba() colour: ${value}`);
  }
  return {
    rgb: [Number(match[1]), Number(match[2]), Number(match[3])],
    alpha: Number(match[4]),
  };
}

function composite(tint: string, over: string): Rgb {
  const { rgb, alpha } = parseRgba(tint);
  const base = parseHex(over);
  return rgb.map((c, i) => alpha * c + (1 - alpha) * base[i]!) as Rgb;
}

function luminance([r, g, b]: Rgb): number {
  const [lr, lg, lb] = [r, g, b].map((c) => {
    const s = c / 255;
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * lr! + 0.7152 * lg! + 0.0722 * lb!;
}

function contrast(a: Rgb, b: Rgb): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi! + 0.05) / (lo! + 0.05);
}

function gradientStops(gradient: string): string[] {
  return [...gradient.matchAll(/#[0-9a-fA-F]{6}/g)].map((m) => m[0]);
}

const MODES = [
  ["light", (key: string) => `[data-preset="${key}"]`],
  [
    "auto-dark",
    (key: string) => `:root:not([data-theme])[data-preset="${key}"]`,
  ],
  ["dark", (key: string) => `[data-theme="dark"][data-preset="${key}"]`],
] as const;

const TEXT_TOKENS = ["--text", "--text-h", "--text-muted", "--accent"];
const STATUS = ["accent", "danger", "success", "warning"] as const;
const SURFACES = ["--bg", "--surface", "--surface-2"];

describe("Lanternfall theme contrast", () => {
  for (const theme of LANTERN_THEMES) {
    const css = stylesheet(theme.key);
    for (const [mode, selector] of MODES) {
      describe(`${theme.key} (${mode})`, () => {
        const tokens = blockFor(css, selector(theme.key));
        const hex = (name: string): Rgb => {
          const value = tokens[name];
          if (!value) {
            throw new Error(`${theme.key} ${mode} does not set ${name}`);
          }
          return parseHex(value);
        };

        it("declares the tokens it would otherwise inherit from the base palette", () => {
          for (const name of [
            "--text-muted",
            "--select-chevron",
            "--shadow-focused",
            "--danger",
            "--success",
            "--warning",
          ]) {
            expect(tokens[name], name).toBeTruthy();
          }
        });

        it("keeps body, muted and accent text readable on every surface", () => {
          for (const fg of [
            ...TEXT_TOKENS,
            "--danger",
            "--success",
            "--warning",
          ]) {
            for (const bg of SURFACES) {
              expect(
                contrast(hex(fg), hex(bg)),
                `${fg} on ${bg}`,
              ).toBeGreaterThanOrEqual(AA);
            }
          }
        });

        it("keeps status text readable on its own tint", () => {
          for (const name of STATUS) {
            const tint = tokens[`--${name}-bg`];
            expect(tint, `--${name}-bg`).toBeTruthy();
            const background = composite(tint!, tokens["--surface"]!);
            expect(
              contrast(hex(`--${name}`), background),
              `--${name} on --${name}-bg`,
            ).toBeGreaterThanOrEqual(AA);
          }
        });

        it("keeps the accent label readable on every fill it sits on", () => {
          const label = hex("--accent-contrast");
          const fills = [
            tokens["--accent"]!,
            tokens["--accent-strong"]!,
            ...gradientStops(tokens["--accent-grad"] ?? ""),
          ];
          expect(fills.length).toBeGreaterThan(2);
          for (const fill of fills) {
            expect(
              contrast(label, parseHex(fill)),
              `--accent-contrast on ${fill}`,
            ).toBeGreaterThanOrEqual(AA);
          }
        });
      });
    }
  }
});
