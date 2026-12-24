import { describe, expect, it } from "vitest";
import type { Plugin } from "@campaignos/plugin-sdk";
import { findCombatPlugin, hasAnyCombatPlugin } from "./combatRegistry";

function plugin(id: string, withCombat: boolean): Plugin {
  return {
    manifest: { id, name: id, version: "1.0.0" },
    ...(withCombat
      ? {
          stateHandlers: [
            {
              key: "combatEncounter",
              create: () => ({
                load: async () => null,
                invoke: async () => null,
                redactForViewer: (state: string | null) => state,
              }),
            },
          ],
          combat: { stateKey: "combatEncounter" },
        }
      : {}),
  };
}

describe("findCombatPlugin", () => {
  it("returns the declared system's combat, with its id", () => {
    const found = findCombatPlugin(
      [plugin("quiet", false), plugin("otherworld", true)],
      "otherworld",
    );

    expect(found?.pluginId).toBe("otherworld");
    expect(found?.combat.stateKey).toBe("combatEncounter");
  });

  it("returns null when no registered plugin has combat", () => {
    expect(findCombatPlugin([plugin("quiet", false)], "quiet")).toBeNull();
  });

  it("returns null for an empty registry", () => {
    expect(findCombatPlugin([], "lantern")).toBeNull();
  });

  it("picks the declared system's combat over an earlier-registered one", () => {
    const found = findCombatPlugin(
      [plugin("lantern", true), plugin("otherworld", true)],
      "otherworld",
    );

    expect(found?.pluginId).toBe("otherworld");
  });

  it("returns null when the declared system has no combat", () => {
    const found = findCombatPlugin(
      [plugin("lantern", true), plugin("quiet", false)],
      "quiet",
    );

    expect(found).toBeNull();
  });

  it("returns null when the declared system is not registered", () => {
    expect(findCombatPlugin([plugin("lantern", true)], "gone")).toBeNull();
  });

  // A core-only campaign has no combat: the server refuses every pluginId
  // for it, so offering one would only produce a window whose every action
  // fails.
  it("returns null when the campaign declares no system", () => {
    const plugins = [plugin("lantern", true), plugin("otherworld", true)];

    expect(findCombatPlugin(plugins, null)).toBeNull();
    expect(findCombatPlugin(plugins, undefined)).toBeNull();
    expect(findCombatPlugin(plugins)).toBeNull();
  });
});

describe("hasAnyCombatPlugin", () => {
  it("answers for the build, not a campaign", () => {
    expect(
      hasAnyCombatPlugin([plugin("quiet", false), plugin("lantern", true)]),
    ).toBe(true);
    expect(hasAnyCombatPlugin([plugin("quiet", false)])).toBe(false);
    expect(hasAnyCombatPlugin([])).toBe(false);
  });
});
