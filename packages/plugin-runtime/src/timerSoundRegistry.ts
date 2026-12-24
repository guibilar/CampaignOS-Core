import { PluginRegistry } from "./PluginRegistry";

// Flat, UI-ready view of every timer sound pack a registered plugin
// contributes — the style picker (ThemeSettingsWindow's Timer sounds
// section) renders this shape directly, plus which plugin owns it for the
// system gate. Deliberately does NOT fold in the built-in styles: the one
// real consumer (apps/web's timerSoundStyles) concatenates its own built-in
// list with this function's output, same split as listAllThemes.
export interface AggregatedTimerSoundPack {
  key: string;
  label: string;
  description?: string | null;
  pluginId: string;
}

export function listAllTimerSoundPacks(
  registry: PluginRegistry,
): AggregatedTimerSoundPack[] {
  return registry.list().flatMap((plugin) =>
    (plugin.timerSoundPacks ?? []).map((pack) => ({
      key: pack.key,
      label: pack.label,
      description: pack.description,
      pluginId: plugin.manifest.id,
    })),
  );
}

/**
 * True only when the pack's owning plugin is also the campaign's declared
 * system — a plugin's sound pack is flavor for that plugin's own table, not
 * a free-for-all any campaign can pick. `systemId: null` ("core only")
 * matches no plugin pack at all — same deny-by-default as
 * isKnownThemeKeyForSystem, and for the same reason.
 */
export function isKnownTimerSoundKeyForSystem(
  key: string,
  registry: PluginRegistry,
  systemId: string | null,
): boolean {
  return listAllTimerSoundPacks(registry).some(
    (pack) => pack.key === key && pack.pluginId === systemId,
  );
}
