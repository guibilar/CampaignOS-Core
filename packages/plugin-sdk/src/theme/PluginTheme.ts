import { isKnownThemePresetKey, ValidationError } from "@campaignos/domain";

// Declarative theme metadata a plugin contributes — becomes a
// [data-preset] value once selected, same cascade the built-in accent
// presets (packages/ui's THEME_PRESETS) already use, just heavier. Kept
// plain data (no loaders) so it's safe to sit on `Plugin.themes` and be
// evaluated eagerly wherever a Plugin object is (including server-side, via
// plugin-runtime's KNOWN_PLUGINS). The actual lazily-loaded stylesheet/
// fonts/icons live in a plugin's separate ./theme-assets export instead —
// the same split `Plugin.entityExtensions` (eager) already has from
// ./ui's PluginUIRegistration (lazy, client-only).
export interface PluginTheme {
  key: string;
  label: string;
  description?: string | null;
  swatch: string;
  supportsColorScheme: readonly ("light" | "dark")[];
}

const KEY_PATTERN = /^[a-z][a-z0-9-]*$/;

export function validatePluginTheme(theme: PluginTheme): void {
  if (!KEY_PATTERN.test(theme.key)) {
    throw new ValidationError(
      `Plugin theme key '${theme.key}' must be lowercase kebab-case (e.g. 'lantern-dusk').`,
    );
  }

  // The built-in presets share the same [data-preset] namespace. A plugin
  // theme named after one would be accepted in every campaign whatever its
  // system (the built-in check runs first) and appear twice in the picker.
  if (isKnownThemePresetKey(theme.key)) {
    throw new ValidationError(
      `Plugin theme key '${theme.key}' is a built-in preset; choose a key of the plugin's own (e.g. prefix it with the plugin id).`,
    );
  }

  if (!theme.label.trim()) {
    throw new ValidationError(`Plugin theme '${theme.key}' requires a label.`);
  }

  if (!theme.swatch.trim()) {
    throw new ValidationError(
      `Plugin theme '${theme.key}' requires a swatch color.`,
    );
  }

  if (theme.supportsColorScheme.length === 0) {
    throw new ValidationError(
      `Plugin theme '${theme.key}' must support at least one color scheme.`,
    );
  }
}
