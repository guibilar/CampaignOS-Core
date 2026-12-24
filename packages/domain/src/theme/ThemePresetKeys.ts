// Curated *built-in* preset keys — used for defaulting (DEFAULT_THEME_PRESET_KEY)
// and by CampaignTheme's own tests in isolation. This is NOT the full set of
// valid keys once plugins are involved: a plugin-contributed theme key (e.g.
// "lantern-dusk") is equally valid but won't appear here. The service layer
// (CampaignThemeService) is where "is this key known right now" gets checked,
// against isKnownThemePresetKey (this list) OR the injected PluginRegistry's
// isKnownThemeKey. A plain string list (not a Prisma enum) so new presets
// never require a schema migration.
export const THEME_PRESET_KEYS = [
  "default",
  "midnight",
  "forest",
  "crimson",
  "sakura",
  "amber",
  "ocean",
] as const;

export type ThemePresetKey = (typeof THEME_PRESET_KEYS)[number];

export const DEFAULT_THEME_PRESET_KEY: ThemePresetKey = "default";

export function isKnownThemePresetKey(value: string): value is ThemePresetKey {
  return (THEME_PRESET_KEYS as readonly string[]).includes(value);
}
