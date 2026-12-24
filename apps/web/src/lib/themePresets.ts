import { DEFAULT_THEME_PRESET_KEY, THEME_PRESETS } from "@campaignos/ui";
import type { ThemePreset } from "@campaignos/ui";
import {
  createDefaultRegistry,
  listAllThemes,
} from "@campaignos/plugin-runtime";

// A built-in preset has no owning plugin (pluginId undefined) and is offered
// in every campaign; a plugin-contributed preset is only for a campaign that
// declares that plugin as its system — see themePresetsForSystem.
export interface AppThemePreset extends ThemePreset {
  pluginId?: string;
}

// Every selectable theme option — built-in accent presets plus whatever
// plugins have registered — in the single shape the picker UIs
// (ThemeSettingsWindow, Taskbar) render. Computed once at module scope,
// same as pluginUI.ts's precomputed registries: the plugin list is static
// for the lifetime of the app (KAN-55's compiler is what would make this
// dynamic).
//
// This lives apart from themeAssets.ts on purpose. Everything here is
// metadata — key, label and a swatch string — so it costs nothing to import.
// themeAssets.ts additionally pulls in a plugin's ./theme-assets module
// (stylesheets, fonts, ~23 chrome icon components per theme), which anything
// that only needs to colour a swatch has no business dragging into its chunk.
export const ALL_THEME_PRESETS: readonly AppThemePreset[] = [
  ...THEME_PRESETS,
  ...listAllThemes(createDefaultRegistry()).map((theme) => ({
    key: theme.key,
    label: theme.label,
    swatch: theme.swatch,
    pluginId: theme.pluginId,
  })),
];

/**
 * The swatch colour for a theme key, or undefined for an unknown key.
 * Resolves plugin theme keys (`lantern-dusk`) as well as the built-ins.
 */
export function themeSwatch(presetKey: string | undefined): string | undefined {
  return ALL_THEME_PRESETS.find((preset) => preset.key === presetKey)?.swatch;
}

/**
 * The presets a picker should actually offer for a campaign: every built-in
 * plus only the plugin theme(s) belonging to the campaign's own declared
 * system. Mirrors the server's isKnownThemeKeyForSystem — `systemId: null`
 * ("core only") offers no plugin theme at all, matching what setPreset will
 * accept. `systemId: undefined` (still loading) is treated the same as
 * null — a picker shouldn't offer an option a not-yet-loaded campaign might
 * reject.
 */
export function themePresetsForSystem(
  systemId: string | null | undefined,
): readonly AppThemePreset[] {
  return ALL_THEME_PRESETS.filter(
    (preset) => !preset.pluginId || preset.pluginId === systemId,
  );
}

/**
 * The preset a campaign actually wears: its stored key when the campaign's
 * own system offers it, otherwise the built-in default — the same fallback
 * useCampaignTheme's resolveThemePresetKey applies on the desktop. Surfaces
 * that only show the campaign default (the dashboard card, the Theme window's
 * selected swatch) use this, so a key left over from a previous system (or a
 * removed plugin) isn't shown as the campaign's theme.
 */
export function availableThemePresetKey(
  presetKey: string | null | undefined,
  systemId: string | null | undefined,
): string {
  return presetKey &&
    themePresetsForSystem(systemId).some((preset) => preset.key === presetKey)
    ? presetKey
    : DEFAULT_THEME_PRESET_KEY;
}
