import { validatePluginThemeAssets } from "@campaignos/plugin-sdk/theme-assets";
import { describe, expect, it } from "vitest";
import { LANTERN_THEMES } from "..";
import { LANTERN_THEME_ASSETS } from "./index";

describe("LANTERN_THEME_ASSETS", () => {
  it("has one valid entry per declared theme, in the same order", () => {
    expect(LANTERN_THEME_ASSETS.map((assets) => assets.key)).toEqual(
      LANTERN_THEMES.map((theme) => theme.key),
    );
    for (const assets of LANTERN_THEME_ASSETS) {
      expect(() => validatePluginThemeAssets(assets)).not.toThrow();
    }
  });

  it("loads a stylesheet that targets the theme's own preset", async () => {
    for (const assets of LANTERN_THEME_ASSETS) {
      const { default: css } = await assets.stylesheet();
      expect(css).toContain(`[data-preset="${assets.key}"]`);
    }
  });
});
