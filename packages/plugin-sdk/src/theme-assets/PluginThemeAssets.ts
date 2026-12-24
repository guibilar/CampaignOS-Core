import { ValidationError } from "@campaignos/domain";
import type { ChromeIconName } from "./ChromeIconName";

export interface PluginThemeFontFace {
  family: string;
  weight?: string;
  style?: "normal" | "italic";
  // Resolved by the consuming bundler (Vite ?url / new URL()), not a raw
  // path — same "lazy loader, not an asset path" shape as
  // PluginUIRegistration.component, so apps/web decides how to load it.
  source: () => Promise<string>;
}

// A theme registers a lazily-loaded component against a chrome icon name —
// mirrors PluginUIRegistration exactly. Kept React-free here (TProps/return
// type are `unknown`); apps/web's ChromeIcon lookup supplies the real React
// types when it consumes this.
export interface PluginThemeIconRegistration<TProps = Record<string, unknown>> {
  name: ChromeIconName;
  component: () => Promise<{ default: (props: TProps) => unknown }>;
}

// The heavy, lazily-loaded half of a plugin theme — deliberately kept out of
// the `Plugin.themes` metadata (see PluginTheme.ts) and out of a plugin's
// main export, exactly like PluginUIRegistration lives in ./ui rather than
// on `Plugin` itself. A plugin ships this from its own ./theme-assets
// subpath; only apps/web imports it, never apps/api.
export interface PluginThemeAssets {
  key: string; // must match a PluginTheme.key declared in Plugin.themes
  stylesheet: () => Promise<{ default: string }>;
  fonts?: PluginThemeFontFace[];
  icons?: PluginThemeIconRegistration[];
  decorativeAssets?: Record<string, () => Promise<string>>;
}

export function validatePluginThemeAssets(assets: PluginThemeAssets): void {
  if (!assets.key.trim()) {
    throw new ValidationError("Plugin theme assets require a key.");
  }

  const iconNames = new Set<string>();
  for (const icon of assets.icons ?? []) {
    if (!icon.name.trim()) {
      throw new ValidationError(
        `Plugin theme assets '${assets.key}' has an icon registration with no name.`,
      );
    }
    if (iconNames.has(icon.name)) {
      throw new ValidationError(
        `Plugin theme assets '${assets.key}' declares icon '${icon.name}' more than once.`,
      );
    }
    iconNames.add(icon.name);
  }
}
