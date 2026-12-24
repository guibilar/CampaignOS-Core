import { PluginRegistry } from "./PluginRegistry";

// Flat, UI-ready view of every theme a registered plugin contributes —
// picker components (ThemeSettingsWindow, Taskbar) render this shape
// directly, the same shape packages/ui's built-in THEME_PRESETS already
// has (key/label/swatch), plus which plugin owns it for attribution.
// Deliberately does NOT fold in the built-in THEME_PRESETS itself: doing so
// would give this framework-agnostic package a new dependency on
// @campaignos/ui. The one real consumer (apps/web) concatenates
// THEME_PRESETS with this function's output itself.
export interface AggregatedTheme {
  key: string;
  label: string;
  description?: string | null;
  swatch: string;
  supportsColorScheme: readonly ("light" | "dark")[];
  pluginId: string;
}

export function listAllThemes(registry: PluginRegistry): AggregatedTheme[] {
  return registry.list().flatMap((plugin) =>
    (plugin.themes ?? []).map((theme) => ({
      key: theme.key,
      label: theme.label,
      description: theme.description,
      swatch: theme.swatch,
      supportsColorScheme: theme.supportsColorScheme,
      pluginId: plugin.manifest.id,
    })),
  );
}

export function isKnownThemeKey(
  key: string,
  registry: PluginRegistry,
): boolean {
  return listAllThemes(registry).some((theme) => theme.key === key);
}

/**
 * Same lookup as isKnownThemeKey, but only true when the theme's owning
 * plugin is also the campaign's declared system — a plugin theme is
 * decoration for that plugin's own table, not a free-for-all skin any
 * campaign can wear. `systemId: null` ("core only") matches no plugin theme
 * at all, same deny-by-default as the entity-extension and plugin-state
 * gates (no permissive-null fallback like findCombatPlugin's, since letting
 * a plugin's theme through by default is exactly the leak being closed).
 */
export function isKnownThemeKeyForSystem(
  key: string,
  registry: PluginRegistry,
  systemId: string | null,
): boolean {
  return listAllThemes(registry).some(
    (theme) => theme.key === key && theme.pluginId === systemId,
  );
}
