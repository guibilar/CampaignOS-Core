import {
  createDefaultRegistry,
  listAllTimerSoundPacks,
} from "@campaignos/plugin-runtime";

// A built-in style has no owning plugin (pluginId undefined) and is offered
// in every campaign; a plugin-contributed pack is only for a campaign that
// declares that plugin as its system — see timerSoundStylesForSystem.
export interface TimerSoundStyle {
  key: string;
  label: string;
  description: string;
  pluginId?: string;
}

// The built-in styles' picker copy lives here rather than in packages/ui or
// packages/domain: unlike theme presets there is no second package that
// renders these (no taskbar personal-override menu — the setting is
// campaign-wide), and domain's TIMER_SOUND_KEYS deliberately carries no UI
// strings. The keys must stay in step with that list.
const BUILTIN_TIMER_SOUND_STYLES: readonly TimerSoundStyle[] = [
  {
    key: "default",
    label: "Classic",
    description: "Soft clicks and a gentle triple beep.",
  },
  {
    key: "wood",
    label: "Wood",
    description: "Warm marimba taps and a rising three-note knock.",
  },
  {
    key: "chime",
    label: "Chime",
    description: "Melodic tones and an ascending three-note chime.",
  },
];

// Built-ins plus whatever plugins have registered, computed once at module
// scope like ALL_THEME_PRESETS. Metadata only — a built-in's WAVs live in
// public/sounds/timers/<key>/ and a plugin's inside its own package, and
// either way timerSound.ts resolves the URL and fetches on demand, so
// importing this costs nothing.
export const ALL_TIMER_SOUND_STYLES: readonly TimerSoundStyle[] = [
  ...BUILTIN_TIMER_SOUND_STYLES,
  ...listAllTimerSoundPacks(createDefaultRegistry()).map((pack) => ({
    key: pack.key,
    label: pack.label,
    description: pack.description ?? "",
    pluginId: pack.pluginId,
  })),
];

/**
 * Whether a persisted key is a style this build can actually play — used to
 * fall back to "default" for e.g. a plugin pack whose plugin was removed,
 * rather than pointing HTMLAudioElements at 404s.
 */
export function isKnownTimerSoundStyleKey(key: string): boolean {
  return ALL_TIMER_SOUND_STYLES.some((style) => style.key === key);
}

/**
 * The styles a picker should actually offer for a campaign: every built-in
 * plus only the pack(s) belonging to the campaign's own declared system.
 * Mirrors the server's isKnownTimerSoundKeyForSystem — `systemId: null`
 * ("core only") offers no plugin pack at all, matching what
 * setCampaignTimerSoundStyle will accept. `systemId: undefined` (still
 * loading) is treated the same as null, same as themePresetsForSystem.
 */
export function timerSoundStylesForSystem(
  systemId: string | null | undefined,
): readonly TimerSoundStyle[] {
  return ALL_TIMER_SOUND_STYLES.filter(
    (style) => !style.pluginId || style.pluginId === systemId,
  );
}
