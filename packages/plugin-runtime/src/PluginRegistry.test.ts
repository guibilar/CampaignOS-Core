import { EntityCategory } from "@campaignos/domain";
import { Plugin } from "@campaignos/plugin-sdk";
import { describe, expect, it } from "vitest";
import { createPluginRegistry } from "./PluginRegistry";

const stubPlugin: Plugin = {
  manifest: { id: "otherworld", name: "Otherworld", version: "0.1.0" },
};

const otherStubPlugin: Plugin = {
  manifest: { id: "lantern", name: "Lanternfall", version: "0.1.0" },
};

describe("createPluginRegistry", () => {
  it("starts empty when given no initial plugins", () => {
    const registry = createPluginRegistry();
    expect(registry.list()).toEqual([]);
  });

  it("registers initial plugins up front", () => {
    const registry = createPluginRegistry([stubPlugin, otherStubPlugin]);
    expect(registry.list()).toHaveLength(2);
    expect(registry.has("otherworld")).toBe(true);
    expect(registry.has("lantern")).toBe(true);
  });

  it("registers and looks up a plugin by id", () => {
    const registry = createPluginRegistry();
    registry.register(stubPlugin);

    expect(registry.get("otherworld")).toBe(stubPlugin);
    expect(registry.getOrThrow("otherworld")).toBe(stubPlugin);
    expect(registry.has("otherworld")).toBe(true);
  });

  it("returns undefined from get() for an unknown id", () => {
    const registry = createPluginRegistry();
    expect(registry.get("nope")).toBeUndefined();
    expect(registry.has("nope")).toBe(false);
  });

  it("throws from getOrThrow() for an unknown id", () => {
    const registry = createPluginRegistry();
    expect(() => registry.getOrThrow("nope")).toThrow("not registered");
  });

  it("rejects registering the same plugin id twice", () => {
    const registry = createPluginRegistry();
    registry.register(stubPlugin);

    expect(() => registry.register(stubPlugin)).toThrow("already registered");
  });

  it("rejects an invalid plugin at registration time", () => {
    const registry = createPluginRegistry();
    const invalid: Plugin = {
      manifest: { id: "OTHER", name: "Ranger", version: "1.0.0" },
    };

    expect(() => registry.register(invalid)).toThrow("kebab-case");
    expect(registry.has("OTHER")).toBe(false);
  });

  it("rejects a second plugin declaring an entityType another plugin already registered", () => {
    const registry = createPluginRegistry();
    registry.register({
      manifest: {
        id: "otherworld",
        name: "Otherworld",
        version: "1.0.0",
      },
      entityExtensions: [
        {
          entityType: "Character",
          category: EntityCategory.CHARACTER,
          fields: [],
        },
      ],
    });

    const colliding: Plugin = {
      manifest: { id: "lantern", name: "Lanternfall", version: "1.0.0" },
      entityExtensions: [
        {
          entityType: "Character",
          category: EntityCategory.CHARACTER,
          fields: [],
        },
      ],
    };

    expect(() => registry.register(colliding)).toThrow(
      "already registered by plugin 'otherworld'",
    );
    expect(registry.has("lantern")).toBe(false);
  });

  it("rejects a second plugin declaring a theme key another plugin already registered", () => {
    const registry = createPluginRegistry();
    registry.register({
      manifest: {
        id: "otherworld",
        name: "Otherworld",
        version: "1.0.0",
      },
      themes: [
        {
          key: "nocturne",
          label: "Nocturne",
          swatch: "#5b2140",
          supportsColorScheme: ["dark"],
        },
      ],
    });

    const colliding: Plugin = {
      manifest: { id: "lantern", name: "Lanternfall", version: "1.0.0" },
      themes: [
        {
          key: "nocturne",
          label: "Nocturne (again)",
          swatch: "#123456",
          supportsColorScheme: ["dark"],
        },
      ],
    };

    expect(() => registry.register(colliding)).toThrow(
      "already registered by plugin 'otherworld'",
    );
    expect(registry.has("lantern")).toBe(false);
  });

  it("rejects a second plugin declaring a timer sound pack key another plugin already registered", () => {
    const registry = createPluginRegistry();
    registry.register({
      manifest: { id: "otherworld", name: "Ranger", version: "1.0.0" },
      timerSoundPacks: [{ key: "gothic-bells", label: "Gothic bells" }],
    });

    expect(() =>
      registry.register({
        manifest: { id: "lantern", name: "Lanternfall", version: "1.0.0" },
        timerSoundPacks: [{ key: "gothic-bells", label: "Bells (again)" }],
      }),
    ).toThrow(
      "timer sound pack 'gothic-bells', already registered by plugin 'otherworld'",
    );
    expect(registry.has("lantern")).toBe(false);
  });
});
