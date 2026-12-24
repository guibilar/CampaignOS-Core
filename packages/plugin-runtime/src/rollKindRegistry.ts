import type { Plugin, RollKindDefinition } from "@campaignos/plugin-sdk";

export interface RegisteredRollKind {
  pluginId: string;
  definition: RollKindDefinition;
}

/**
 * The registered roll kind a persisted `DiceRoll.kind` names, if any.
 *
 * Takes the QUALIFIED id as stored — `"lanternfall:skillCheck"` — and
 * splits it back into the plugin that owns it and the kind that plugin
 * declared. Returns null for a kind nothing registers: a roll written by a
 * plugin that has since been removed, or one whose kind was renamed. That is
 * a display-time fallback, not an error; the roll's dice are still real.
 *
 * Deliberately does not compare against a campaign's `systemId` — same split
 * as entityExtensionRegistry's findEntityExtension and combatRegistry's
 * findCombatPlugin: the decision differs by caller, and apps/web's
 * describeRoll is where it is made.
 */
export function findRollKind(
  plugins: readonly Plugin[],
  qualifiedKind: string,
): RegisteredRollKind | null {
  const separator = qualifiedKind.indexOf(":");
  if (separator <= 0) {
    return null;
  }
  const pluginId = qualifiedKind.slice(0, separator);
  const kind = qualifiedKind.slice(separator + 1);

  const plugin = plugins.find(
    (candidate) => candidate.manifest.id === pluginId,
  );
  const definition = plugin?.rollKinds?.find(
    (candidate) => candidate.kind === kind,
  );

  return plugin && definition ? { pluginId, definition } : null;
}

/**
 * Every roll kind every registered plugin declares, qualified.
 *
 * apps/api uses this to reject a roll naming a kind nothing can decode,
 * rather than persisting a row no surface will ever be able to read back.
 */
export function listQualifiedRollKinds(plugins: readonly Plugin[]): string[] {
  return plugins.flatMap((plugin) =>
    (plugin.rollKinds ?? []).map(
      (definition) => `${plugin.manifest.id}:${definition.kind}`,
    ),
  );
}
