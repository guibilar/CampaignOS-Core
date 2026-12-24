// Curated color presets, applied via a [data-preset] attribute on <html>
// alongside the existing [data-theme] (light/dark) attribute — see the
// preset blocks in tokens.css. Plain data, not a component: keeps the door
// open for a future plugin system to register more presets without either
// package needing a rework, since consumers just render this list.
//
// Keys must match packages/domain's THEME_PRESET_KEYS (server-side
// validation lives there; this is the label/swatch metadata for the picker).
export interface ThemePreset {
  key: string;
  label: string;
  /** Representative accent color for a swatch dot in the picker UI. */
  swatch: string;
}

export const THEME_PRESETS: readonly ThemePreset[] = [
  { key: "default", label: "Default", swatch: "#3b6bff" },
  { key: "midnight", label: "Midnight", swatch: "#4f46e5" },
  { key: "forest", label: "Forest", swatch: "#2f9e58" },
  { key: "crimson", label: "Crimson", swatch: "#e0344c" },
  { key: "sakura", label: "Sakura", swatch: "#e0578f" },
  { key: "amber", label: "Amber", swatch: "#d98a1f" },
  { key: "ocean", label: "Ocean", swatch: "#1b8fa3" },
];

export const DEFAULT_THEME_PRESET_KEY = "default";
