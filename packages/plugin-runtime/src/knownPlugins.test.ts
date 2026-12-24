import { describe, expect, it } from "vitest";
import { validatePlugin } from "@campaignos/plugin-sdk";
import { KNOWN_PLUGINS } from "./knownPlugins";
import { findCombatPlugin } from "./combatRegistry";

// KNOWN_PLUGINS is the one sanctioned place core names a concrete game
// system, so it's also the one place a malformed registration would be found
// only at runtime — createDefaultRegistry validates on boot, but a plugin
// whose declarations merely disagree with each other boots fine and then
// quietly does nothing.
describe("KNOWN_PLUGINS", () => {
  it("registers at least one plugin", () => {
    // Otherwise every conformance assertion below passes vacuously.
    expect(KNOWN_PLUGINS.length).toBeGreaterThan(0);
  });

  it.each(KNOWN_PLUGINS.map((plugin) => [plugin.manifest.id, plugin] as const))(
    "%s satisfies the plugin contract",
    (_id, plugin) => {
      expect(() => validatePlugin(plugin)).not.toThrow();
    },
  );

  it.each(KNOWN_PLUGINS.map((plugin) => [plugin.manifest.id, plugin] as const))(
    "%s backs any combat it declares with a matching state handler",
    (_id, plugin) => {
      if (!plugin.combat) return;
      const keys = (plugin.stateHandlers ?? []).map(
        (registration) => registration.key,
      );

      // The window reads the encounter from combat.stateKey while the server
      // serves it from a stateHandlers entry — disagreement means combat
      // silently never loads.
      expect(keys).toContain(plugin.combat.stateKey);
    },
  );

  it("resolves a combat provider the Combat window can use", () => {
    const withCombat = KNOWN_PLUGINS.find((p) => p.combat);
    if (!withCombat) return; // A build with no combat-capable system is legitimate.
    const found = findCombatPlugin(KNOWN_PLUGINS, withCombat.manifest.id);

    expect(KNOWN_PLUGINS.map((p) => p.manifest.id)).toContain(found.pluginId);
    expect(found.combat.stateKey).toBeTruthy();
  });
});
