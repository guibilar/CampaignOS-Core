import type { DiceRollOutcomeTier } from "@campaignos/plugin-sdk";

// Vibration patterns in the [buzz, pause, buzz, ...] shape navigator.vibrate
// takes. Deliberately short: this fires for every roll anyone in the
// campaign makes, so it has to read as punctuation rather than as an alert.
//
// The two decisive outcomes get a double pulse so they're distinguishable
// from an ordinary roll without looking at the screen — which is the point
// of haptics at a table, where the phone is often face-down or in a hand
// while someone else is talking. `critical` and `fumble` share a shape and
// differ in weight, since a phone motor can't render a "good" buzz and a
// "bad" buzz any other way.
const PATTERN: Record<DiceRollOutcomeTier, number | number[]> = {
  critical: [28, 45, 55],
  success: 22,
  failure: 22,
  fumble: [55, 45, 28],
};

// An unclassified roll — no plugin extension recognized the entity type, so
// there is no pass/fail to convey, same as MobileStatusBar rendering its
// banner neutrally.
const NEUTRAL_PATTERN = 18;

// Haptic counterpart to playDiceRollSound. Same trigger, same "every roll in
// the campaign, including your own" reach, and the same tolerance for doing
// nothing: a device without a vibration motor is the common case, not an
// error.
//
// No-ops rather than throwing whenever the platform declines, and there are
// three separate ways it does:
//   - the API is absent entirely (every desktop browser, and iOS Safari,
//     which has never shipped it);
//   - it exists but the page has never been interacted with, so the browser
//     rejects the call under its user-activation rule;
//   - the OS has vibration off system-wide, in which case it returns true
//     and does nothing.
// None of those is worth a console warning the way a missing sound file is
// (see diceRollSound), because none of them indicates anything is wrong.
export function playDiceRollHaptic(
  tier: DiceRollOutcomeTier | null | undefined,
): void {
  if (typeof navigator === "undefined" || !("vibrate" in navigator)) {
    return;
  }

  try {
    navigator.vibrate(tier ? PATTERN[tier] : NEUTRAL_PATTERN);
  } catch {
    // Chrome throws instead of returning false when the call is blocked for
    // lack of a prior user gesture. A missed buzz is not worth surfacing.
  }
}
