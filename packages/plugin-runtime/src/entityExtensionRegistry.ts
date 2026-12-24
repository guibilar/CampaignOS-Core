import type { EntityExtension, Plugin } from "@campaignos/plugin-sdk";

export interface RegisteredEntityExtension {
  pluginId: string;
  extension: EntityExtension;
}

/**
 * The registered plugin that declares `entityType`, if any.
 *
 * Deliberately does not compare against a campaign's `systemId` itself — that
 * decision differs by caller (EntityService rejects a mismatch outright,
 * since an entity type drives the character-sheet UI and is not something a
 * campaign should get "for free" from another system; other callers may only
 * need to know whether *some* schema exists, e.g. to compute which
 * extensionValues keys carry over on a type change). Same split as
 * combatRegistry's findCombatPlugin vs. its consumers.
 */
export function findEntityExtension(
  plugins: readonly Plugin[],
  entityType: string,
): RegisteredEntityExtension | null {
  for (const plugin of plugins) {
    const extension = plugin.entityExtensions?.find(
      (candidate) => candidate.entityType === entityType,
    );
    if (extension) {
      return { pluginId: plugin.manifest.id, extension };
    }
  }
  return null;
}
