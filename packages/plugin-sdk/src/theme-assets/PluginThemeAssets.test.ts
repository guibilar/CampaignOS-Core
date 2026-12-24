import { describe, expect, it } from "vitest";
import {
  PluginThemeAssets,
  validatePluginThemeAssets,
} from "./PluginThemeAssets";

const validAssets: PluginThemeAssets = {
  key: "lantern-dusk",
  stylesheet: () => Promise.resolve({ default: "" }),
  icons: [
    {
      name: "windowClose",
      component: () => Promise.resolve({ default: () => null }),
    },
  ],
};

describe("validatePluginThemeAssets", () => {
  it("accepts well-formed assets", () => {
    expect(() => validatePluginThemeAssets(validAssets)).not.toThrow();
  });

  it("rejects an empty key", () => {
    expect(() =>
      validatePluginThemeAssets({ ...validAssets, key: "" }),
    ).toThrow("require a key");
  });

  it("rejects a duplicate icon name", () => {
    expect(() =>
      validatePluginThemeAssets({
        ...validAssets,
        icons: [...validAssets.icons!, ...validAssets.icons!],
      }),
    ).toThrow("more than once");
  });
});
