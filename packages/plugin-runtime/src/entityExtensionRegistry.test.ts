import { describe, expect, it } from "vitest";
import { EntityCategory } from "@campaignos/domain";
import type { Plugin } from "@campaignos/plugin-sdk";
import { findEntityExtension } from "./entityExtensionRegistry";

function plugin(id: string, entityTypes: string[]): Plugin {
  return {
    manifest: { id, name: id, version: "1.0.0" },
    entityExtensions: entityTypes.map((entityType) => ({
      entityType,
      category: EntityCategory.CHARACTER,
      fields: [],
    })),
  };
}

describe("findEntityExtension", () => {
  it("returns the plugin that declares the entity type, with its id", () => {
    const found = findEntityExtension(
      [plugin("quiet", []), plugin("lantern", ["Wayfarer"])],
      "Wayfarer",
    );

    expect(found?.pluginId).toBe("lantern");
    expect(found?.extension.entityType).toBe("Wayfarer");
  });

  it("returns null when no registered plugin declares the type", () => {
    expect(
      findEntityExtension([plugin("lantern", ["Wayfarer"])], "Location"),
    ).toBeNull();
  });

  it("returns null for an empty registry", () => {
    expect(findEntityExtension([], "Wayfarer")).toBeNull();
  });

  it("takes the first declaring plugin when several declare the same type", () => {
    const found = findEntityExtension(
      [plugin("lantern", ["NPC"]), plugin("otherworld", ["NPC"])],
      "NPC",
    );

    expect(found?.pluginId).toBe("lantern");
  });
});
