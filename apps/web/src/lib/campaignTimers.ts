import type { MeterBand } from "@campaignos/ui";

import type { CampaignTimersQuery } from "../gql/graphql";

// The timer shape every surface reads. Taken straight off the query's element
// type so it stays in lockstep with the document — the subscription's `timer`
// selects the identical field set, so both feed the same helpers.
export type CampaignTimerView = CampaignTimersQuery["campaignTimers"][number];

/**
 * The query's timers with the subscription's per-timer overrides folded in
 * (null meaning deleted or hidden). An override whose entry is still the very
 * object `superseded` holds arrived before the last reconnect re-read, so the
 * re-read describes that timer more recently than it does and the override
 * is skipped — otherwise an event received before the socket dropped would
 * shadow the catch-up forever, keeping a since-paused timer running or a
 * since-deleted one on screen.
 *
 * `queryAsOfMs` is the server instant a fresh (non-stale) query result
 * describes. A timer that result leaves out is one this viewer can no longer
 * see — deleted, or hidden from a role they were since demoted to, which the
 * subscription never reports because it drops those events for them. So an
 * override for an id the query omits is dropped when it is strictly older than
 * the query; one at or after it (a timer created since) still wins.
 */
export function mergeTimerOverrides(
  queryTimers: readonly CampaignTimerView[],
  overrides: Readonly<Record<string, CampaignTimerView | null>>,
  superseded: Readonly<Record<string, CampaignTimerView | null>> = {},
  queryAsOfMs?: number,
): CampaignTimerView[] {
  // Insertion order is the query's order (oldest first); a timer created
  // mid-session arrives via subscription and lands at the end, which keeps
  // that ordering rather than shuffling the list under the reader.
  const byId = new Map<string, CampaignTimerView>(
    queryTimers.map((timer) => [timer.id, timer]),
  );

  for (const [id, timer] of Object.entries(overrides)) {
    if (id in superseded && superseded[id] === timer) {
      continue;
    }

    if (timer === null) {
      byId.delete(id);
    } else if (
      queryAsOfMs !== undefined &&
      !byId.has(id) &&
      Date.parse(timer.serverNow) < queryAsOfMs
    ) {
      continue;
    } else {
      byId.set(id, timer);
    }
  }

  return [...byId.values()];
}

/**
 * How far this client's `Date.now()` is behind the server's clock, in
 * milliseconds. Add it to a local timestamp to get server time.
 *
 * This is the whole reason `serverNow` rides along on every timer payload. A
 * timer is stored as an absolute `startedAt` in server time; a player whose
 * laptop is a minute fast would otherwise compute a reading a minute off, and
 * two players at the same table would disagree. Correcting by the offset
 * makes every client render the same number from the same data.
 */
export function serverOffsetMs(serverNow: string, clientNowMs: number): number {
  const parsed = Date.parse(serverNow);

  // An unparseable timestamp means no correction rather than NaN poisoning
  // every subsequent reading — a slightly-off clock beats a blank one.
  return Number.isNaN(parsed) ? 0 : parsed - clientNowMs;
}

/**
 * Live elapsed seconds at `serverNowMs`, fractional part included.
 *
 * Mirrors `CampaignTimer.elapsedSecondsAt` in `packages/domain` exactly — the
 * server never sends a live reading, only the pieces to compute one, so this
 * derivation has to exist on both sides. Keep the two in step.
 */
export function elapsedSecondsAt(
  timer: CampaignTimerView,
  serverNowMs: number,
): number {
  if (timer.state !== "RUNNING" || !timer.startedAt) {
    return timer.elapsedSeconds;
  }

  const startedAtMs = Date.parse(timer.startedAt);

  if (Number.isNaN(startedAtMs)) {
    return timer.elapsedSeconds;
  }

  // Clamped at zero for the same reason the domain clamps: a clock correction
  // between the start write and this read must not report less time elapsed
  // than is already banked.
  return timer.elapsedSeconds + Math.max(0, (serverNowMs - startedAtMs) / 1000);
}

/** Seconds left at `serverNowMs`, or null for a stopwatch, which has no target. */
export function remainingSecondsAt(
  timer: CampaignTimerView,
  serverNowMs: number,
): number | null {
  if (timer.durationSeconds === null || timer.durationSeconds === undefined) {
    return null;
  }

  return timer.durationSeconds - elapsedSecondsAt(timer, serverNowMs);
}

export function isExpired(
  timer: CampaignTimerView,
  serverNowMs: number,
): boolean {
  const remaining = remainingSecondsAt(timer, serverNowMs);

  return remaining !== null && remaining <= 0;
}

/**
 * What a timer's readout should show: a countdown counts down, a stopwatch
 * counts up.
 */
export function displaySecondsAt(
  timer: CampaignTimerView,
  serverNowMs: number,
): number {
  return (
    remainingSecondsAt(timer, serverNowMs) ??
    elapsedSecondsAt(timer, serverNowMs)
  );
}

/**
 * How full a countdown's progress bar is, 0..1. Null for a stopwatch, which
 * has nothing to be a fraction of.
 */
export function progressAt(
  timer: CampaignTimerView,
  serverNowMs: number,
): number | null {
  if (!timer.durationSeconds) {
    return null;
  }

  const elapsed = elapsedSecondsAt(timer, serverNowMs);

  return Math.min(1, Math.max(0, elapsed / timer.durationSeconds));
}

export type TimerUrgency = "healthy" | "wounded" | "critical" | "expired";

/**
 * Which band of the shared gauge ramp a countdown is in. Reuses the
 * `--gauge-ok`/`--gauge-warn`/`--gauge-bad`/`--gauge-spent` tokens rather
 * than inventing a timer-specific palette — tokens.css documents that ramp as
 * deliberately generic, and "running out" reads the same as "running low".
 *
 * A stopwatch is always healthy: counting up, it is never running out of
 * anything.
 */
export function urgencyAt(
  timer: CampaignTimerView,
  serverNowMs: number,
): TimerUrgency {
  const remaining = remainingSecondsAt(timer, serverNowMs);

  if (remaining === null) {
    return "healthy";
  }

  if (remaining <= 0) {
    return "expired";
  }

  const fraction = timer.durationSeconds
    ? remaining / timer.durationSeconds
    : 1;

  // Whichever threshold trips first: a fraction of the whole for long timers,
  // an absolute floor for short ones. A 20-second turn clock spends its last
  // 10 seconds in the red without needing its own thresholds.
  if (fraction <= 0.1 || remaining <= 10) {
    return "critical";
  }

  if (fraction <= 0.25 || remaining <= 30) {
    return "wounded";
  }

  return "healthy";
}

// The gauge ramp's last step is called "spent" — one word for a bar that has
// run out, whether of health or of time (see ui's MeterBand). A timer's own
// word for it stays "expired", which is what a countdown has actually done.
export function meterBandFor(urgency: TimerUrgency): MeterBand {
  return urgency === "expired" ? "spent" : urgency;
}

/**
 * The one timer the taskbar pill shows, out of however many are running.
 *
 * Most urgent wins: a countdown nearest its end beats a calmer one, and any
 * countdown beats a stopwatch, which has no deadline to miss. Nothing running
 * means no pill at all — a stopped timer is not news.
 */
export function pickMostUrgent(
  timers: CampaignTimerView[],
  serverNowMs: number,
): CampaignTimerView | null {
  const running = timers.filter((timer) => timer.state === "RUNNING");

  if (running.length === 0) {
    return null;
  }

  const withDeadline = running.filter(
    (timer) => remainingSecondsAt(timer, serverNowMs) !== null,
  );

  if (withDeadline.length === 0) {
    // All stopwatches — show the one that has been going longest, which is
    // the session timer people actually glance at.
    return withDeadline
      .concat(running)
      .reduce((longest, timer) =>
        elapsedSecondsAt(timer, serverNowMs) >
        elapsedSecondsAt(longest, serverNowMs)
          ? timer
          : longest,
      );
  }

  return withDeadline.reduce((nearest, timer) =>
    (remainingSecondsAt(timer, serverNowMs) ?? Infinity) <
    (remainingSecondsAt(nearest, serverNowMs) ?? Infinity)
      ? timer
      : nearest,
  );
}

/** The campaign's round clock, if it has one. At most one can exist. */
export function findRoundTimer(
  timers: CampaignTimerView[],
): CampaignTimerView | null {
  return timers.find((timer) => timer.mode === "ROUND") ?? null;
}
