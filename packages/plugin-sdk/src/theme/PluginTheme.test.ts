import { describe, expect, it } from "vitest";
import { PluginTheme, validatePluginTheme } from "./PluginTheme";

const validTheme: PluginTheme = {
  key: "lantern-dusk",
  label: "1920s — Art Deco",
  description: "Gilded parchment and gold rule for the Jazz Age.",
  swatch: "#B8902E",
  supportsColorScheme: ["light", "dark"],
};

describe("validatePluginTheme", () => {
  it("accepts a well-formed theme", () => {
    expect(() => validatePluginTheme(validTheme)).not.toThrow();
  });

  // Built-in presets share the [data-preset] namespace; a plugin key named
  // after one would be accepted in every campaign and listed twice.
  it.each(["default", "midnight"])("rejects the built-in key %s", (key) => {
    expect(() => validatePluginTheme({ ...validTheme, key })).toThrow(
      "built-in",
    );
  });

  it("rejects a non-kebab-case key", () => {
    expect(() =>
      validatePluginTheme({ ...validTheme, key: "Lantern1920s" }),
    ).toThrow("kebab-case");
  });

  it("rejects an empty label", () => {
    expect(() => validatePluginTheme({ ...validTheme, label: "  " })).toThrow(
      "requires a label",
    );
  });

  it("rejects an empty swatch", () => {
    expect(() => validatePluginTheme({ ...validTheme, swatch: "" })).toThrow(
      "requires a swatch color",
    );
  });

  it("rejects a theme with no supported color scheme", () => {
    expect(() =>
      validatePluginTheme({ ...validTheme, supportsColorScheme: [] }),
    ).toThrow("at least one color scheme");
  });
});
