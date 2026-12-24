import type { PluginUIRegistration } from "@campaignos/plugin-sdk/ui";
import type { PluginThemeAssets } from "@campaignos/plugin-sdk/theme-assets";
import type { PluginTimerSoundAssets } from "@campaignos/plugin-sdk";
import { LANTERN_PLUGIN_UI } from "@campaignos/lantern-plugin/ui";
import { LANTERN_THEME_ASSETS } from "@campaignos/lantern-plugin/theme-assets";
import { LANTERN_TIMER_SOUND_ASSETS } from "@campaignos/lantern-plugin/timer-sound-assets";

export interface KnownPluginModules {
  ui?: PluginUIRegistration[];
  themeAssets?: PluginThemeAssets[];
  timerSoundAssets?: PluginTimerSoundAssets[];
}

/**
 * The one place apps/web names a concrete plugin — a plugin's browser-only
 * exports, keyed back to its manifest id.
 *
 * This cannot move onto the `Plugin` object in plugin-runtime's KNOWN_PLUGINS,
 * which is otherwise where a plugin declares itself. Those two subpaths
 * resolve to React and CSS source that the plugin's own tsconfig excludes from
 * its main build, precisely so the eager root export stays importable by
 * apps/api. Hanging them off `Plugin` would drag JSX into the server's
 * dependency graph; making them lazy loaders instead would force the
 * module-scope component tables in pluginUI.ts to become async, and those are
 * synchronous on purpose (see the comment there — a stable component
 * reference per entity type is what stops cards remounting mid-render).
 *
 * So adding a plugin is two entries: one in plugin-runtime's knownPlugins.ts,
 * and one here. Both go away when the compiler (KAN-55) generates the
 * registries.
 */
export const KNOWN_PLUGIN_MODULES: Record<string, KnownPluginModules> = {
  lanternfall: {
    ui: LANTERN_PLUGIN_UI,
    themeAssets: LANTERN_THEME_ASSETS,
    timerSoundAssets: LANTERN_TIMER_SOUND_ASSETS,
  },
};
