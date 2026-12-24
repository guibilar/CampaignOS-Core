// Curated *built-in* timer sound style keys — used for defaulting
// (DEFAULT_TIMER_SOUND_KEY) and by CampaignTheme's own tests in isolation.
// This is NOT the full set of valid keys once plugins are involved: a
// plugin-contributed pack key (e.g. "lantern-bell") is equally valid but
// won't appear here. The service layer (CampaignThemeService) is where "is
// this key known right now" gets checked, against isKnownTimerSoundKey
// (this list) OR the injected PluginRegistry's timer sound registry. A
// plain string list (not a Prisma enum) so new styles never require a
// schema migration — same reasoning as THEME_PRESET_KEYS.
export const TIMER_SOUND_KEYS = ["default", "wood", "chime"] as const;

export type TimerSoundKey = (typeof TIMER_SOUND_KEYS)[number];

export const DEFAULT_TIMER_SOUND_KEY: TimerSoundKey = "default";

export function isKnownTimerSoundKey(value: string): value is TimerSoundKey {
  return (TIMER_SOUND_KEYS as readonly string[]).includes(value);
}
