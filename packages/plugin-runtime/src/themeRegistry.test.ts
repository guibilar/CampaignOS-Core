import { Plugin } from "@campaignos/plugin-sdk";
import { describe, expect, it } from "vitest";
import { createPluginRegistry } from "./PluginRegistry";
import {
  isKnownThemeKey,
  isKnownThemeKeyForSystem,
  listAllThemes,
} from "./themeRegistry";

const lanternStub: Plugin = {
  manifest: {
    id: "lanternfall",
    name: "Lanternfall",
    version: "1.0.0",
  },
  themes: [
    {
      key: "lantern-dusk",
      label: "1920s — Art Deco",
      swatch: "#B8902E",
      supportsColorScheme: ["light", "dark"],
    },
    {
      key: "lantern-field",
      label: "1930s — Streamline Moderne",
      swatch: "#9C6B2E",
      supportsColorScheme: ["light", "dark"],
    },
  ],
};

const themelessStub: Plugin = {
  manifest: { id: "otherworld", name: "Ranger", version: "1.0.0" },
};

describe("listAllThemes", () => {
  it("returns an empty list when no plugin declares a theme", () => {
    const registry = createPluginRegistry([themelessStub]);
    expect(listAllThemes(registry)).toEqual([]);
  });

  it("flattens every registered plugin's themes, tagged with pluginId", () => {
    const registry = createPluginRegistry([lanternStub, themelessStub]);
    const themes = listAllThemes(registry);

    expect(themes).toHaveLength(2);
    expect(themes.map((t) => t.key)).toEqual(["lantern-dusk", "lantern-field"]);
    expect(themes[0].pluginId).toBe("lanternfall");
  });
});

describe("isKnownThemeKey", () => {
  it("returns true for a plugin-registered key", () => {
    const registry = createPluginRegistry([lanternStub]);
    expect(isKnownThemeKey("lantern-dusk", registry)).toBe(true);
  });

  it("returns false for an unknown key", () => {
    const registry = createPluginRegistry([lanternStub]);
    expect(isKnownThemeKey("made-up", registry)).toBe(false);
  });
});

describe("isKnownThemeKeyForSystem", () => {
  it("returns true when the theme's owning plugin matches the declared system", () => {
    const registry = createPluginRegistry([lanternStub]);
    expect(
      isKnownThemeKeyForSystem("lantern-dusk", registry, "lanternfall"),
    ).toBe(true);
  });

  it("returns false for a plugin theme when the campaign has no declared system", () => {
    const registry = createPluginRegistry([lanternStub]);
    expect(isKnownThemeKeyForSystem("lantern-dusk", registry, null)).toBe(
      false,
    );
  });

  it("returns false for a plugin theme when the campaign declares a different system", () => {
    const registry = createPluginRegistry([lanternStub]);
    expect(
      isKnownThemeKeyForSystem("lantern-dusk", registry, "otherworld"),
    ).toBe(false);
  });

  it("returns false for an unknown key regardless of systemId", () => {
    const registry = createPluginRegistry([lanternStub]);
    expect(isKnownThemeKeyForSystem("made-up", registry, "lanternfall")).toBe(
      false,
    );
  });
});
