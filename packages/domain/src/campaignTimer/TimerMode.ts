// How a timer counts. Plain string unions validated here rather than Prisma
// enums, same call as COMBAT_MODES/CAMPAIGN_KINDS on Campaign — a fourth mode
// then ships without a migration.
//
// STOPWATCH counts up from zero with no target. COUNTDOWN counts down from
// `durationSeconds` to zero. ROUND is a COUNTDOWN that also carries a round
// number: the per-turn shot clock for combat, restarted on every round.
export const TIMER_MODES = ["STOPWATCH", "COUNTDOWN", "ROUND"] as const;

export type TimerMode = (typeof TIMER_MODES)[number];

// IDLE means "never started, or reset back to zero". PAUSED keeps whatever
// has accumulated so far. There is deliberately no EXPIRED state: expiry is a
// derivation of `remainingSecondsAt(now)`, not a transition, so nothing has to
// tick server-side to record it (see CampaignTimer's header comment).
export const TIMER_STATES = ["IDLE", "RUNNING", "PAUSED"] as const;

export type TimerState = (typeof TIMER_STATES)[number];

export function isTimerMode(value: string): value is TimerMode {
  return (TIMER_MODES as readonly string[]).includes(value);
}

export function isTimerState(value: string): value is TimerState {
  return (TIMER_STATES as readonly string[]).includes(value);
}

// COUNTDOWN and ROUND count towards zero, so both require a duration and both
// can expire; STOPWATCH has neither. Every place that asks "does this timer
// have a target?" goes through here rather than re-listing the two modes.
export function modeRequiresDuration(mode: TimerMode): boolean {
  return mode === "COUNTDOWN" || mode === "ROUND";
}
