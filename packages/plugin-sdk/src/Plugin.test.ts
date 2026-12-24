import { EntityCategory } from "@campaignos/domain";
import { describe, expect, it } from "vitest";
import { Plugin, validatePlugin } from "./Plugin";
import type { PluginStateHandler } from "./state";

function stubStateHandler(): PluginStateHandler {
  return {
    load: async () => null,
    invoke: async () => null,
    // Nothing in this stub's state names an entity, so scoping it to a viewer
    // is the identity — the contract still requires the method to exist.
    redactForViewer: (state) => state,
  };
}

// A stub OTHER plugin exercising every extension point — proves plugin-sdk's
// types are sufficient for a real plugin package (KAN-56+) to implement
// against, and gives KAN-54's loader something concrete to register.
const otherworldStub: Plugin = {
  manifest: {
    id: "otherworld",
    name: "Otherworld",
    version: "0.1.0",
    description: "Character sheets and guild relationships.",
  },
  entityExtensions: [
    {
      entityType: "Ranger",
      category: EntityCategory.CHARACTER,
      fields: [
        {
          key: "guild",
          label: "Guild",
          type: "enum",
          required: true,
          options: ["Smith", "Weaver", "Banker"],
        },
        {
          key: "generation",
          label: "Generation",
          type: "number",
          required: true,
          min: 4,
          max: 16,
        },
        {
          key: "humanity",
          label: "Humanity",
          type: "number",
          required: true,
          min: 0,
          max: 10,
        },
      ],
    },
  ],
  relationshipTypes: [
    { type: "MENTOR_OF", label: "Mentor of", inverseOf: "PUPIL_OF" },
    { type: "PUPIL_OF", label: "Pupil of", inverseOf: "MENTOR_OF" },
  ],
  eventTypes: [
    { type: "EMBRACE", label: "Embrace" },
    { type: "DIABLERIE", label: "Diablerie" },
  ],
  themes: [
    {
      key: "otherworld-nocturne",
      label: "Nocturne",
      swatch: "#5b2140",
      supportsColorScheme: ["dark"],
    },
  ],
};

describe("validatePlugin", () => {
  it("accepts a fully-populated stub plugin", () => {
    expect(() => validatePlugin(otherworldStub)).not.toThrow();
  });

  it("accepts a plugin with no declared extension points", () => {
    expect(() =>
      validatePlugin({
        manifest: { id: "empty", name: "Empty", version: "1.0.0" },
      }),
    ).not.toThrow();
  });

  it("rejects a non-kebab-case plugin id", () => {
    expect(() =>
      validatePlugin({
        manifest: { id: "OTHER", name: "Ranger", version: "1.0.0" },
      }),
    ).toThrow("kebab-case");
  });

  // DiceRoll's kind pattern requires single hyphens between alphanumeric
  // runs; an id that registered with a trailing or doubled hyphen had every
  // one of its roll kinds rejected at roll time.
  it.each(["foo-", "a--b"])(
    "rejects a plugin id its roll kinds could never use: %s",
    (id) => {
      expect(() =>
        validatePlugin({ manifest: { id, name: "X", version: "1.0.0" } }),
      ).toThrow("kebab-case");
    },
  );

  it("rejects a non-semver version", () => {
    expect(() =>
      validatePlugin({
        manifest: { id: "otherworld", name: "Ranger", version: "v1" },
      }),
    ).toThrow("semver");
  });

  it("rejects a duplicate entity extension type", () => {
    expect(() =>
      validatePlugin({
        manifest: { id: "otherworld", name: "Ranger", version: "1.0.0" },
        entityExtensions: [
          {
            entityType: "Ranger",
            category: EntityCategory.CHARACTER,
            fields: [],
          },
          {
            entityType: "Ranger",
            category: EntityCategory.CHARACTER,
            fields: [],
          },
        ],
      }),
    ).toThrow("more than once");
  });

  it("accepts declared roll kinds", () => {
    expect(() =>
      validatePlugin({
        manifest: { id: "otherworld", name: "Ranger", version: "1.0.0" },
        rollKinds: [
          {
            kind: "skillCheck",
            parseMetadata: (raw) => raw as Record<string, unknown>,
            describe: () => ({ summary: "Skill check", tier: "success" }),
          },
        ],
      }),
    ).not.toThrow();
  });

  it("rejects a duplicate roll kind", () => {
    expect(() =>
      validatePlugin({
        manifest: { id: "otherworld", name: "Ranger", version: "1.0.0" },
        rollKinds: [
          {
            kind: "skillCheck",
            parseMetadata: (raw) => raw as Record<string, unknown>,
            describe: () => ({ summary: "a", tier: null }),
          },
          {
            kind: "skillCheck",
            parseMetadata: (raw) => raw as Record<string, unknown>,
            describe: () => ({ summary: "b", tier: null }),
          },
        ],
      }),
    ).toThrow("more than once");
  });

  // The host prepends the plugin id; a kind that includes one would be
  // persisted as "otherworld:otherworld:skillCheck" and resolve to nothing.
  it("rejects a roll kind that qualifies itself with a plugin id", () => {
    expect(() =>
      validatePlugin({
        manifest: { id: "otherworld", name: "Ranger", version: "1.0.0" },
        rollKinds: [
          {
            kind: "otherworld:skillCheck",
            parseMetadata: (raw) => raw as Record<string, unknown>,
            describe: () => ({ summary: "a", tier: null }),
          },
        ],
      }),
    ).toThrow("must not include the plugin id");
  });

  it("rejects a roll kind missing its describe", () => {
    expect(() =>
      validatePlugin({
        manifest: { id: "otherworld", name: "Ranger", version: "1.0.0" },
        rollKinds: [
          {
            kind: "skillCheck",
            parseMetadata: (raw) => raw as Record<string, unknown>,
          } as unknown as (typeof otherworldStub.rollKinds & object)[number],
        ],
      }),
    ).toThrow("must declare a describe function");
  });

  it("rejects a duplicate relationship type", () => {
    expect(() =>
      validatePlugin({
        manifest: { id: "otherworld", name: "Ranger", version: "1.0.0" },
        relationshipTypes: [
          { type: "MENTOR_OF", label: "Mentor of" },
          { type: "MENTOR_OF", label: "Mentor of (again)" },
        ],
      }),
    ).toThrow("more than once");
  });

  it("rejects a duplicate event type", () => {
    expect(() =>
      validatePlugin({
        manifest: { id: "otherworld", name: "Ranger", version: "1.0.0" },
        eventTypes: [
          { type: "EMBRACE", label: "Embrace" },
          { type: "EMBRACE", label: "Embrace again" },
        ],
      }),
    ).toThrow("more than once");
  });

  it("rejects a duplicate theme key", () => {
    expect(() =>
      validatePlugin({
        manifest: { id: "otherworld", name: "Ranger", version: "1.0.0" },
        themes: [
          {
            key: "otherworld-nocturne",
            label: "Nocturne",
            swatch: "#5b2140",
            supportsColorScheme: ["dark"],
          },
          {
            key: "otherworld-nocturne",
            label: "Nocturne again",
            swatch: "#5b2140",
            supportsColorScheme: ["dark"],
          },
        ],
      }),
    ).toThrow("more than once");
  });

  it("rejects a malformed theme", () => {
    expect(() =>
      validatePlugin({
        manifest: { id: "otherworld", name: "Ranger", version: "1.0.0" },
        themes: [
          {
            key: "Nocturne",
            label: "Nocturne",
            swatch: "#5b2140",
            supportsColorScheme: ["dark"],
          },
        ],
      }),
    ).toThrow("kebab-case");
  });

  it("rejects a duplicate timer sound pack key", () => {
    expect(() =>
      validatePlugin({
        manifest: { id: "otherworld", name: "Ranger", version: "1.0.0" },
        timerSoundPacks: [
          { key: "otherworld-gothic", label: "Gothic" },
          { key: "otherworld-gothic", label: "Gothic again" },
        ],
      }),
    ).toThrow("more than once");
  });

  it("rejects a malformed timer sound pack", () => {
    expect(() =>
      validatePlugin({
        manifest: { id: "otherworld", name: "Ranger", version: "1.0.0" },
        timerSoundPacks: [{ key: "Gothic", label: "Gothic" }],
      }),
    ).toThrow("kebab-case");
  });

  it("accepts declared state handlers", () => {
    expect(() =>
      validatePlugin({
        manifest: { id: "otherworld", name: "Ranger", version: "1.0.0" },
        stateHandlers: [
          { key: "combatEncounter", create: () => stubStateHandler() },
          { key: "chronicleClock", create: () => stubStateHandler() },
        ],
      }),
    ).not.toThrow();
  });

  it("rejects a duplicate state handler key", () => {
    expect(() =>
      validatePlugin({
        manifest: { id: "otherworld", name: "Ranger", version: "1.0.0" },
        stateHandlers: [
          { key: "combatEncounter", create: () => stubStateHandler() },
          { key: "combatEncounter", create: () => stubStateHandler() },
        ],
      }),
    ).toThrow("more than once");
  });

  it("rejects a malformed state handler key", () => {
    expect(() =>
      validatePlugin({
        manifest: { id: "otherworld", name: "Ranger", version: "1.0.0" },
        stateHandlers: [
          { key: "combat-encounter", create: () => stubStateHandler() },
        ],
      }),
    ).toThrow("camelCase");
  });

  it("accepts a combat extension backed by a declared state handler", () => {
    expect(() =>
      validatePlugin({
        manifest: { id: "otherworld", name: "Ranger", version: "1.0.0" },
        stateHandlers: [
          { key: "combatEncounter", create: () => stubStateHandler() },
        ],
        combat: { stateKey: "combatEncounter" },
      }),
    ).not.toThrow();
  });

  it("rejects a combat state key with no matching state handler", () => {
    // The window would read a slot the server serves nothing for, and combat
    // would silently never load.
    expect(() =>
      validatePlugin({
        manifest: { id: "otherworld", name: "Ranger", version: "1.0.0" },
        stateHandlers: [
          { key: "combatEncounter", create: () => stubStateHandler() },
        ],
        combat: { stateKey: "theFight" },
      }),
    ).toThrow("no matching state handler");
  });

  it("rejects a combat extension that names no state key", () => {
    expect(() =>
      validatePlugin({
        manifest: { id: "otherworld", name: "Ranger", version: "1.0.0" },
        combat: { stateKey: "  " },
      }),
    ).toThrow("must name the state key");
  });
});
