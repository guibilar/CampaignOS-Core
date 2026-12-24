import type { TimerSoundCue } from "@campaignos/plugin-sdk";

import { KNOWN_PLUGIN_MODULES } from "./knownPluginModules";
import { createSoundEffectCache } from "./soundEffect";

// The timer cues, in the campaign's chosen style. Which style is active is
// campaign-level state (CampaignTheme.timerSoundKey) pushed in by
// useCampaignTheme via setTimerSoundStyle — the play functions stay
// zero-arg so their call sites (TimersWindow, TimerCompletionListener)
// never carry theme plumbing.
//
// A built-in style's four WAVs live at the same conventional path under
// public/, emitted by scripts/generateTimerSounds.mjs. A plugin's pack
// instead hands over URLs its own bundle emitted, so its audio stays inside
// its own package — see plugin-sdk's PluginTimerSoundAssets.

const DEFAULT_STYLE = "default";

// Every registered plugin's cue URLs, flattened by pack key — the same
// shape (and the same "the association lives in knownPluginModules.ts")
// as themeAssets.ts's ASSETS_BY_KEY.
const PLUGIN_CUES: Record<
  string,
  Record<TimerSoundCue, string>
> = Object.fromEntries(
  Object.values(KNOWN_PLUGIN_MODULES).flatMap((modules) =>
    (modules.timerSoundAssets ?? []).map(
      (assets) => [assets.key, assets.cues] as const,
    ),
  ),
);

function soundUrl(style: string, cue: string): string {
  // hasOwn, not a truthiness check on the lookup: `style` reaches here from
  // persisted campaign state, and a bare `PLUGIN_CUES[style]` would resolve
  // "constructor" (and friends) to an inherited function — the same guard,
  // and the same reason, as applyPluginTheme's.
  if (Object.hasOwn(PLUGIN_CUES, style)) {
    return PLUGIN_CUES[style][cue as TimerSoundCue];
  }
  return `/sounds/timers/${style}/timer-${cue}.wav`;
}

// One effect per (style, cue), kept for the whole session. Per-STYLE caching
// (not just per-cue) is what keeps the autoplay unlock working across a style
// switch: the unlock sticks to a specific element, so unlockTimerCompleteAudio
// and playTimerCompleteSound must keep resolving to the same one for whichever
// style is active — and a switched-away-from style's already-unlocked elements
// stay warm in case the owner switches back.
const timerCue = createSoundEffectCache(
  soundUrl,
  (style, cue) => `Timer ${cue} sound (${style})`,
);

let activeStyle = DEFAULT_STYLE;

/**
 * Point the zero-arg play functions at a style. Called by useCampaignTheme
 * whenever the campaign's timerSoundKey (re)loads; callers are expected to
 * have validated the key (isKnownTimerSoundStyleKey) so this never aims at
 * a 404. Deliberately does not create elements eagerly — the first play or
 * unlock does.
 */
export function setTimerSoundStyle(style: string): void {
  activeStyle = style;
}

// The action sounds need no unlock: every timer control button is itself the
// click that triggers its own sound, same as sessionControlSound.ts. The
// completion chime is different — it fires off the local tick when a
// countdown crosses zero, outside any user gesture's call stack, so browsers
// will silently block it unless its element was unlocked earlier. Call this
// synchronously from any timer control's click handler; it unlocks the ACTIVE
// style, so after a mid-session switch the next control click re-arms the new
// one.
export function unlockTimerCompleteAudio(): void {
  const style = activeStyle;
  // Marked as in flight at once, so a burst of gestures during the same
  // attempt doesn't start several; a refusal clears it again so the next
  // gesture retries. A style only counts as unlocked once the browser has
  // actually allowed playback — on iOS a touch pointerdown is refused, and
  // marking the style done on that first attempt meant it was never retried.
  pendingStyles.add(style);
  void timerCue(style, "complete")
    .unlock()
    .then((unlocked) => {
      pendingStyles.delete(style);
      if (unlocked) {
        unlockedStyles.add(style);
      }
    });
}

// Styles whose completion element has been through a gesture unlock the
// browser accepted. The timer controls are writer-only, so a Player or
// Observer never clicks one: TimerCompletionListener primes the chime from
// the viewer's own gestures instead, and asks again after a style switch or
// a refused attempt.
const unlockedStyles = new Set<string>();
const pendingStyles = new Set<string>();

/**
 * Unlock the active style's completion chime unless it already has been (or
 * an attempt is in flight). Safe to call from every user gesture: once a
 * style is unlocked it does nothing, so a click made while the chime is
 * ringing never cuts it off.
 */
export function primeTimerCompleteAudio(): void {
  if (unlockedStyles.has(activeStyle) || pendingStyles.has(activeStyle)) {
    return;
  }
  unlockTimerCompleteAudio();
}

export function playTimerStartSound(): void {
  timerCue(activeStyle, "start").play();
}

export function playTimerPauseSound(): void {
  timerCue(activeStyle, "pause").play();
}

export function playTimerResetSound(): void {
  timerCue(activeStyle, "reset").play();
}

export function playTimerCompleteSound(): void {
  timerCue(activeStyle, "complete").play();
}

/**
 * Demo a style's time's-up cue from the settings picker. Resolves through the
 * same cache as playTimerCompleteSound, so the owner's preview click — a real
 * user gesture — doubles as that style's autoplay unlock before the style is
 * even selected.
 */
export function previewTimerCompleteSound(style: string): void {
  unlockedStyles.add(style);
  timerCue(style, "complete").play();
}
