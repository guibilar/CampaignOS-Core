import { KNOWN_PLUGINS } from "@campaignos/plugin-runtime";

// The RPG systems a campaign can declare, derived from the registered
// plugins' manifests. Derived (not hand-listed) so this file never names a
// concrete plugin — same boundary discipline as pluginUI.ts; the only files
// allowed to name one are knownPluginModules.ts and plugin-runtime's
// knownPlugins.ts (see eslint.pluginBoundary.js).
export interface KnownSystem {
  id: string;
  name: string;
}

export const KNOWN_SYSTEMS: readonly KnownSystem[] = KNOWN_PLUGINS.map(
  (plugin) => ({
    id: plugin.manifest.id,
    name: plugin.manifest.name,
  }),
);

export function systemName(systemId: string | null | undefined): string | null {
  if (!systemId) {
    return null;
  }
  return (
    KNOWN_SYSTEMS.find((system) => system.id === systemId)?.name ?? systemId
  );
}
