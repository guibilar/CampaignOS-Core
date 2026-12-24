import { afterEach, describe, expect, it, vi } from "vitest";
import { getChromeIconOverride } from "@campaignos/ui";
import {
  ALL_THEME_PRESETS,
  applyPluginTheme,
  fontFaceSource,
  teardownPluginTheme,
} from "./themeAssets";
import { KNOWN_PLUGIN_MODULES } from "./knownPluginModules";

afterEach(() => {
  teardownPluginTheme();
});

describe("ALL_THEME_PRESETS", () => {
  it("includes both built-in presets and the Lanternfall decade themes", () => {
    const keys = ALL_THEME_PRESETS.map((preset) => preset.key);
    expect(keys).toContain("default");
    expect(keys).toContain("lantern-dusk");
    expect(keys).toContain("lantern-field");
    expect(keys).toContain("lantern-night");
  });
});

describe("applyPluginTheme", () => {
  it("is a no-op for a built-in preset key", async () => {
    await applyPluginTheme("midnight");
    expect(document.querySelector("style[data-plugin-theme]")).toBeNull();
  });

  it("injects a stylesheet and registers icon overrides for a plugin theme key", async () => {
    await applyPluginTheme("lantern-dusk");

    const styleEl = document.querySelector(
      'style[data-plugin-theme="lantern-dusk"]',
    );
    expect(styleEl).not.toBeNull();
    expect(getChromeIconOverride("windowClose")).toBeDefined();
  });

  it("tears down the previous theme when switching to a different one", async () => {
    await applyPluginTheme("lantern-dusk");
    await applyPluginTheme("lantern-field");

    expect(
      document.querySelector('style[data-plugin-theme="lantern-dusk"]'),
    ).toBeNull();
    expect(
      document.querySelector('style[data-plugin-theme="lantern-field"]'),
    ).not.toBeNull();
  });

  // The key comes from the per-user personal theme override, which the
  // workspace mutation stores without validating. A key naming an inherited
  // Object member used to survive the "did we find assets?" check (it resolves
  // to a function, which is truthy) and then throw on assets.stylesheet() —
  // after teardown() had already removed whatever theme was active, so the
  // desktop was left unstyled by a value the user set on themselves.
  it.each([
    "constructor",
    "toString",
    "valueOf",
    "__proto__",
    "hasOwnProperty",
  ])("is a no-op for the inherited Object key %j", async (key) => {
    await applyPluginTheme("lantern-dusk");

    await expect(applyPluginTheme(key)).resolves.toBeUndefined();

    expect(document.querySelector("style[data-plugin-theme]")).toBeNull();
  });

  // The preset effect's cleanup tears down and the next run re-applies, so a
  // switch away and back (or StrictMode's replay) puts two loads of the same
  // key in flight. Both used to inject, and teardown only removed one.
  it("injects once when a load is torn down and re-applied mid-flight", async () => {
    const first = applyPluginTheme("lantern-dusk");
    teardownPluginTheme();
    const second = applyPluginTheme("lantern-dusk");
    await Promise.all([first, second]);

    expect(document.querySelectorAll("style[data-plugin-theme]")).toHaveLength(
      1,
    );

    teardownPluginTheme();
    expect(document.querySelector("style[data-plugin-theme]")).toBeNull();
  });

  // A stale chunk after a deploy rejects the import. That used to leave the
  // key marked active with nothing applied, so every later apply of it
  // returned early — and the rejection went unhandled, since the caller
  // fires and forgets.
  it("tries again after a theme's stylesheet fails to load", async () => {
    const assets = Object.values(KNOWN_PLUGIN_MODULES)
      .flatMap((modules) => modules.themeAssets ?? [])
      .find((entry) => entry.key === "lantern-dusk")!;
    const stylesheet = vi
      .spyOn(assets, "stylesheet")
      .mockRejectedValueOnce(
        new Error("Failed to fetch dynamically imported module"),
      );

    await expect(applyPluginTheme("lantern-dusk")).resolves.toBeUndefined();
    expect(document.querySelector("style[data-plugin-theme]")).toBeNull();

    await applyPluginTheme("lantern-dusk");
    expect(
      document.querySelector('style[data-plugin-theme="lantern-dusk"]'),
    ).not.toBeNull();
    stylesheet.mockRestore();
  });

  it("is a no-op when called again with the same key", async () => {
    await applyPluginTheme("lantern-dusk");
    const first = document.querySelector("style[data-plugin-theme]");

    await applyPluginTheme("lantern-dusk");
    const second = document.querySelector("style[data-plugin-theme]");

    expect(second).toBe(first);
  });
});

describe("teardownPluginTheme", () => {
  it("removes the injected stylesheet and clears icon overrides", async () => {
    await applyPluginTheme("lantern-dusk");

    teardownPluginTheme();

    expect(document.querySelector("style[data-plugin-theme]")).toBeNull();
    expect(getChromeIconOverride("windowClose")).toBeUndefined();
  });
});

describe("fontFaceSource", () => {
  it("quotes the URL so spaces and parentheses survive", () => {
    expect(fontFaceSource("/assets/My Font (1).woff2")).toBe(
      'url("/assets/My Font (1).woff2")',
    );
  });

  it("escapes quotes, backslashes and newlines", () => {
    expect(fontFaceSource('a"b\\c\nd')).toBe('url("a\\"b\\\\c\\A d")');
  });
});
