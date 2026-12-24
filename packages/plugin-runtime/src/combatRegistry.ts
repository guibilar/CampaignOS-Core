import type { CombatExtension, Plugin } from "@campaignos/plugin-sdk";

export interface RegisteredCombat {
  pluginId: string;
  combat: CombatExtension;
}

/**
 * The registered plugin that provides combat, if any.
 *
 * The host's Combat window is one shell serving whichever RPG system is
 * installed, so it needs to know which plugin's state slot to read and whose
 * turn-order rule to apply — this is how it finds out without naming a
 * plugin. Returns null when no registered plugin has combat, which is the
 * host's cue not to offer the window at all.
 *
 * Only the campaign's own declared system (`Campaign.systemId`) qualifies —
 * a campaign running system A must not get system B's combat engine just
 * because B registered first. Without a declared system (null/undefined)
 * there is no combat at all, which is exactly what the server enforces
 * (apps/api's assertPluginMatchesCampaignSystem refuses every pluginId for
 * a core-only campaign). This used to fall back to the first plugin with
 * combat, so a core-only campaign was offered a Combat window whose every
 * action the server then rejected, and every page load queried a state
 * slot it was never allowed to read.
 *
 * To ask "does any installed system provide combat at all" (a build-wide
 * question, not a campaign's), use `hasAnyCombatPlugin`.
 */
export function findCombatPlugin(
  plugins: readonly Plugin[],
  systemId?: string | null,
): RegisteredCombat | null {
  if (systemId == null) {
    return null;
  }

  for (const plugin of plugins) {
    if (plugin.combat && plugin.manifest.id === systemId) {
      return { pluginId: plugin.manifest.id, combat: plugin.combat };
    }
  }
  return null;
}

/** Whether any of `plugins` provides combat, regardless of campaign. */
export function hasAnyCombatPlugin(plugins: readonly Plugin[]): boolean {
  return plugins.some((plugin) => plugin.combat !== undefined);
}
