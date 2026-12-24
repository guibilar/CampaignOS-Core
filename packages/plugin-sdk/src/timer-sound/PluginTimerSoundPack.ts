import { isKnownTimerSoundKey, ValidationError } from "@campaignos/domain";

// Shared by a pack and its assets, which must agree on the key that joins
// them.
const KEY_PATTERN = /^[a-z][a-z0-9-]*$/;

// Declarative timer-sound pack metadata a plugin contributes — the key
// becomes CampaignTheme.timerSoundKey once the owner selects it. Kept plain
// data (no loaders) so it's safe to sit on `Plugin.timerSoundPacks` and be
// evaluated eagerly wherever a Plugin object is (including server-side, via
// plugin-runtime's KNOWN_PLUGINS). The audio itself is the other half —
// PluginTimerSoundAssets below, which a plugin ships from its own
// browser-only subpath exactly as it ships PluginThemeAssets.
export interface PluginTimerSoundPack {
  key: string;
  label: string;
  description?: string | null;
}

// The four moments a timer makes a sound. A pack must cover all of them:
// there is no per-cue fallback to another pack, because half a pack is a
// style that changes character depending on which button was pressed.
export const TIMER_SOUND_CUES = [
  "start",
  "pause",
  "reset",
  "complete",
] as const;

export type TimerSoundCue = (typeof TIMER_SOUND_CUES)[number];

/**
 * A pack's actual audio, keyed back to its metadata by `key`.
 *
 * URLs rather than lazy loaders, unlike PluginThemeAssets: a URL string is
 * what `new Audio()` takes, and the host's play path is synchronous on
 * purpose — the browser autoplay unlock binds to one HTMLAudioElement, so a
 * promise between "the user clicked" and "an element exists" would break it.
 * The bytes are still lazy in the way that matters: nothing is fetched until
 * an element with that URL first plays.
 *
 * A plugin resolves these through its own bundler (`import url from
 * "./x.wav?url"`), which is what keeps the files inside the plugin package.
 * Before this existed, a plugin's WAVs had to be dropped into apps/web's
 * public directory and served by path convention — a plugin's assets living
 * in core, invisible to the plugin boundary.
 */
export interface PluginTimerSoundAssets {
  key: string; // must match a PluginTimerSoundPack.key
  cues: Record<TimerSoundCue, string>;
}

export function validatePluginTimerSoundAssets(
  assets: PluginTimerSoundAssets,
): void {
  if (!KEY_PATTERN.test(assets.key)) {
    throw new ValidationError(
      `Plugin timer sound assets key '${assets.key}' must be lowercase kebab-case (e.g. 'lantern-bell').`,
    );
  }

  for (const cue of TIMER_SOUND_CUES) {
    if (!assets.cues[cue]?.trim()) {
      throw new ValidationError(
        `Plugin timer sound assets '${assets.key}' is missing a URL for the '${cue}' cue.`,
      );
    }
  }
}

export function validatePluginTimerSoundPack(pack: PluginTimerSoundPack): void {
  if (!KEY_PATTERN.test(pack.key)) {
    throw new ValidationError(
      `Plugin timer sound pack key '${pack.key}' must be lowercase kebab-case (e.g. 'lantern-bell').`,
    );
  }

  // The built-in packs share the same CampaignTheme.timerSoundKey namespace.
  // A plugin pack named 'wood' would pass the server's built-in check in
  // every campaign, and the web client resolves plugin cues first, so it
  // would replace the built-in sound everywhere — same reason PluginTheme
  // refuses built-in preset keys.
  if (isKnownTimerSoundKey(pack.key)) {
    throw new ValidationError(
      `Plugin timer sound pack key '${pack.key}' is a built-in pack; choose a key of the plugin's own (e.g. prefix it with the plugin id).`,
    );
  }

  if (!pack.label.trim()) {
    throw new ValidationError(
      `Plugin timer sound pack '${pack.key}' requires a label.`,
    );
  }
}
