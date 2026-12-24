import { normalizeDisplayText } from "../shared/displayName";
import { ValidationError } from "../shared";
import { CampaignTimerId } from "./CampaignTimerId";
import {
  isTimerMode,
  isTimerState,
  modeRequiresDuration,
  TimerMode,
  TimerState,
} from "./TimerMode";

export const MAX_TIMER_LABEL_LENGTH = 100;
// 24 hours. Not a technical limit — a table timer measured in days is a typo,
// and the cap keeps the countdown formatter to at most hh:mm:ss.
export const MAX_TIMER_DURATION_SECONDS = 86_400;
export const MAX_TIMER_ROUND = 9_999;

export interface CreateCampaignTimerProps {
  campaignId: string;
  label: string;
  mode: TimerMode;
  durationSeconds?: number | null;
  visibleToPlayers?: boolean;
  // Only meaningful in ROUND mode; see the `AutoAdvanceTurn` getter.
  autoAdvanceTurn?: boolean;
}

export interface RehydrateCampaignTimerProps {
  id: CampaignTimerId;
  campaignId: string;
  label: string;
  mode: string;
  state: string;
  durationSeconds: number | null;
  elapsedSeconds: number;
  startedAt: Date | null;
  roundNumber: number;
  visibleToPlayers: boolean;
  autoAdvanceTurn: boolean;
  createdAt: Date;
  updatedAt: Date;
}

/**
 * A campaign-scoped clock measuring real time at the table: a stopwatch, a
 * countdown, or a combat round clock (a countdown that also counts rounds).
 *
 * **This aggregate never ticks.** It persists *when* a run started, not how
 * far along it is: `elapsedSeconds` is what accumulated across previous runs,
 * and `startedAt` is set only while RUNNING. Everything live is derived from
 * those two plus an instant supplied by the caller —
 * `elapsedSecondsAt(now)` and friends. Three things fall out of that, and all
 * three are the reason for it:
 *
 * - no server-side interval, cron or job has to exist for a timer to run;
 * - a running timer emits no traffic at all, only its state transitions do;
 * - a client that reloads or joins the session late reconstructs the exact
 *   same number as everyone else from one read.
 *
 * Expiry follows the same rule: there is no EXPIRED state to transition into,
 * `isExpiredAt(now)` just answers the question whenever it's asked.
 *
 * Every mutator takes `now` rather than calling `new Date()` itself, so the
 * service layer owns the clock and the tests don't need fake timers.
 */
export class CampaignTimer {
  private constructor(
    private readonly idValue: CampaignTimerId,
    private readonly campaignIdValue: string,
    private labelValue: string,
    private modeValue: TimerMode,
    private stateValue: TimerState,
    private durationSecondsValue: number | null,
    private elapsedSecondsValue: number,
    private startedAtValue: Date | null,
    private roundNumberValue: number,
    private visibleToPlayersValue: boolean,
    private autoAdvanceTurnValue: boolean,
    private readonly createdAtValue: Date,
    private updatedAtValue: Date,
  ) {
    validateLabel(labelValue);
    validateDuration(modeValue, durationSecondsValue);
    validateElapsed(elapsedSecondsValue);
    validateRound(roundNumberValue);
    validateRunState(stateValue, startedAtValue);
  }

  static create(props: CreateCampaignTimerProps): CampaignTimer {
    const now = new Date();

    return new CampaignTimer(
      CampaignTimerId.create(),
      props.campaignId,
      normalizeLabel(props.label),
      props.mode,
      "IDLE",
      normalizeDuration(props.mode, props.durationSeconds),
      0,
      null,
      1,
      props.visibleToPlayers ?? true,
      // False, unlike visibleToPlayers above: a clock that moves the turn on
      // by itself is a strong opinion about how a table plays, and a table
      // that wants it will say so.
      normalizeAutoAdvance(props.mode, props.autoAdvanceTurn ?? false),
      now,
      now,
    );
  }

  static rehydrate(props: RehydrateCampaignTimerProps): CampaignTimer {
    return new CampaignTimer(
      props.id,
      props.campaignId,
      props.label,
      parseMode(props.mode),
      parseState(props.state),
      props.durationSeconds,
      props.elapsedSeconds,
      props.startedAt,
      props.roundNumber,
      props.visibleToPlayers,
      props.autoAdvanceTurn,
      props.createdAt,
      props.updatedAt,
    );
  }

  get Id(): CampaignTimerId {
    return this.idValue;
  }

  get CampaignId(): string {
    return this.campaignIdValue;
  }

  get Label(): string {
    return this.labelValue;
  }

  get Mode(): TimerMode {
    return this.modeValue;
  }

  get State(): TimerState {
    return this.stateValue;
  }

  get DurationSeconds(): number | null {
    return this.durationSecondsValue;
  }

  /**
   * Time banked from *previous* runs only — NOT the live reading. A client
   * showing a running timer must add the time since `StartedAt` itself; see
   * `elapsedSecondsAt`.
   */
  get ElapsedSeconds(): number {
    return this.elapsedSecondsValue;
  }

  get StartedAt(): Date | null {
    return this.startedAtValue;
  }

  get RoundNumber(): number {
    return this.roundNumberValue;
  }

  get VisibleToPlayers(): boolean {
    return this.visibleToPlayersValue;
  }

  get IsRunning(): boolean {
    return this.stateValue === "RUNNING";
  }

  /**
   * Whether reaching zero moves the combat turn on, or only changes what the
   * clock says.
   *
   * Off by default and only meaningful in ROUND mode. A shot clock that rings
   * and then waits for the Storyteller to press Next Turn anyway is a clock the
   * table stops trusting — but a clock that moves the turn on by itself is a
   * strong opinion about how a table plays, which is why it is opt-in.
   *
   * Nothing server-side acts on this, and that stays true: expiry is derived,
   * never stored, so there is no moment on the server at which a timer "runs
   * out". The advance is driven by a client, and *which* client is the part
   * that needs care — see the listener in apps/web.
   */
  get AutoAdvanceTurn(): boolean {
    return this.autoAdvanceTurnValue;
  }

  get CreatedAt(): Date {
    return this.createdAtValue;
  }

  get UpdatedAt(): Date {
    return this.updatedAtValue;
  }

  /** Live elapsed time at `now`, fractional seconds included. */
  elapsedSecondsAt(now: Date): number {
    if (this.stateValue !== "RUNNING" || this.startedAtValue === null) {
      return this.elapsedSecondsValue;
    }

    const sinceStart = (now.getTime() - this.startedAtValue.getTime()) / 1000;

    // A clock that went backwards (an NTP correction between the start write
    // and this read) would otherwise report less than what's already banked.
    return this.elapsedSecondsValue + Math.max(0, sinceStart);
  }

  /** Seconds left at `now`, or null for a stopwatch, which has no target. */
  remainingSecondsAt(now: Date): number | null {
    if (this.durationSecondsValue === null) {
      return null;
    }

    return this.durationSecondsValue - this.elapsedSecondsAt(now);
  }

  isExpiredAt(now: Date): boolean {
    const remaining = this.remainingSecondsAt(now);

    return remaining !== null && remaining <= 0;
  }

  /**
   * Start, or resume from a pause. Starting an already-running timer is a
   * no-op rather than an error: this backs a button, and re-clicking it must
   * not restart the run and lose what's on the clock.
   */
  start(now: Date): void {
    if (this.stateValue === "RUNNING") {
      return;
    }

    this.stateValue = "RUNNING";
    this.startedAtValue = now;
    this.touch();
  }

  /**
   * Stop the clock, banking the current run at millisecond resolution.
   *
   * It used to round to the nearest second, which looked harmless against a
   * display that shows whole seconds and was not: every pause could gain or
   * lose up to half a second, a session of stop-start drifted by that much per
   * cycle, and a stopwatch started and paused within half a second banked
   * nothing — toggled quickly, it never advanced at all. Rounded to the
   * millisecond only to keep float noise out of the stored value.
   */
  pause(now: Date): void {
    if (this.stateValue !== "RUNNING") {
      return;
    }

    this.elapsedSecondsValue = Math.max(
      0,
      Math.round(this.elapsedSecondsAt(now) * 1000) / 1000,
    );
    this.stateValue = "PAUSED";
    this.startedAtValue = null;
    this.touch();
  }

  /** Back to zero and stopped, round counter included. */
  reset(): void {
    this.stateValue = "IDLE";
    this.elapsedSecondsValue = 0;
    this.startedAtValue = null;
    this.roundNumberValue = 1;
    this.touch();
  }

  /**
   * Move the round clock on: bump (or set) the round number and put the
   * countdown back to zero.
   *
   * `round` exists so a combat system that already owns a round number can
   * mirror it here instead of the two counting independently and drifting
   * apart; omitted, this increments.
   *
   * Deliberately preserves the current state rather than forcing RUNNING. A
   * Storyteller who never started the shot clock doesn't want advancing a
   * round to start one; one who did want it running gets it restarted from
   * this instant.
   *
   * `expectedStartedAt` makes the advance a compare-and-swap on the run this
   * caller saw: when the clock has been restarted since (its `startedAt`
   * moved), the advance is a no-op and this returns false. That is what lets
   * two of one Storyteller's devices both react to the same expiry without the
   * second restarting the next combatant's turn a beat after the first did —
   * the round number alone can't tell them apart, since a turn advance within
   * a round leaves it unchanged. Omitted, the advance always applies.
   */
  advanceRound(
    now: Date,
    round?: number,
    expectedStartedAt?: Date | null,
  ): boolean {
    if (this.modeValue !== "ROUND") {
      throw new ValidationError(
        "Only a round-clock timer tracks combat rounds.",
      );
    }

    if (
      expectedStartedAt !== undefined &&
      (this.startedAtValue?.getTime() ?? null) !==
        (expectedStartedAt?.getTime() ?? null)
    ) {
      return false;
    }

    const next = round ?? this.roundNumberValue + 1;
    validateRound(next);

    this.roundNumberValue = next;
    this.elapsedSecondsValue = 0;
    this.startedAtValue = this.stateValue === "RUNNING" ? now : null;
    this.touch();
    return true;
  }

  rename(label: string): void {
    const normalized = normalizeLabel(label);
    validateLabel(normalized);

    this.labelValue = normalized;
    this.touch();
  }

  /**
   * Retarget the clock. Changing to or from a mode with a duration re-runs the
   * duration rules, so a stopwatch can't become a countdown of nothing.
   * Leaving ROUND mode drops the round back to 1 — a round number on a
   * stopwatch is noise nothing would ever read.
   */
  changeMode(mode: TimerMode, durationSeconds?: number | null): void {
    const duration = normalizeDuration(
      mode,
      durationSeconds === undefined
        ? this.durationSecondsValue
        : durationSeconds,
    );

    this.modeValue = mode;
    this.durationSecondsValue = duration;

    if (mode !== "ROUND") {
      this.roundNumberValue = 1;
    }

    // Retargeted away from ROUND, this setting has nothing left to advance —
    // and leaving it set means a stopwatch flipped back to ROUND months later
    // silently starts driving the table's combat. Same reasoning as the round
    // number above, with a consequence.
    this.autoAdvanceTurnValue = normalizeAutoAdvance(
      mode,
      this.autoAdvanceTurnValue,
    );

    this.touch();
  }

  setDuration(durationSeconds: number | null): void {
    this.durationSecondsValue = normalizeDuration(
      this.modeValue,
      durationSeconds,
    );
    this.touch();
  }

  setVisibleToPlayers(visible: boolean): void {
    this.visibleToPlayersValue = visible;
    this.touch();
  }

  /**
   * Turn the shot clock's own teeth on or off.
   *
   * Refused outright on a timer that is not in ROUND mode, rather than stored
   * and ignored: a setting that silently does nothing is one a table believes
   * is working, and this one's failure mode is a combat that does not advance
   * when everyone at the table expects it to.
   */
  setAutoAdvanceTurn(autoAdvance: boolean): void {
    if (autoAdvance && this.modeValue !== "ROUND") {
      throw new ValidationError(
        "Only a round-clock timer can advance the turn on its own.",
      );
    }

    this.autoAdvanceTurnValue = autoAdvance;
    this.touch();
  }

  private touch(): void {
    this.updatedAtValue = new Date();
  }
}

function normalizeLabel(label: string): string {
  return normalizeDisplayText(label);
}

function validateLabel(label: string): void {
  if (label.length === 0) {
    throw new ValidationError("Timer label cannot be empty.");
  }

  if (label.length > MAX_TIMER_LABEL_LENGTH) {
    throw new ValidationError(
      `Timer label cannot exceed ${MAX_TIMER_LABEL_LENGTH} characters.`,
    );
  }
}

// A stopwatch has no target, so any duration handed to one is dropped rather
// than rejected: the edit form keeps the field mounted while the mode select
// changes, and sending the stale value along shouldn't be an error.
function normalizeDuration(
  mode: TimerMode,
  durationSeconds: number | null | undefined,
): number | null {
  if (!modeRequiresDuration(mode)) {
    return null;
  }

  const duration = durationSeconds ?? null;
  validateDuration(mode, duration);

  return duration;
}

function validateDuration(
  mode: TimerMode,
  durationSeconds: number | null,
): void {
  if (!modeRequiresDuration(mode)) {
    return;
  }

  if (
    durationSeconds === null ||
    !Number.isInteger(durationSeconds) ||
    durationSeconds <= 0 ||
    durationSeconds > MAX_TIMER_DURATION_SECONDS
  ) {
    throw new ValidationError(
      `A countdown needs a whole number of seconds between 1 and ${MAX_TIMER_DURATION_SECONDS}.`,
    );
  }
}

function validateElapsed(elapsedSeconds: number): void {
  if (!Number.isFinite(elapsedSeconds) || elapsedSeconds < 0) {
    throw new ValidationError(
      "Timer elapsed time must be a finite number of seconds, not negative.",
    );
  }
}

/**
 * Auto-advance only survives in ROUND mode. Expressed as a normalizer rather
 * than a validator because `changeMode` has to be able to *silently* clear it
 * — retargeting a clock is not the moment to reject a setting the caller did
 * not mention.
 */
function normalizeAutoAdvance(mode: TimerMode, autoAdvance: boolean): boolean {
  return mode === "ROUND" ? autoAdvance : false;
}

function validateRound(roundNumber: number): void {
  if (
    !Number.isInteger(roundNumber) ||
    roundNumber < 1 ||
    roundNumber > MAX_TIMER_ROUND
  ) {
    throw new ValidationError(
      `A combat round must be a whole number between 1 and ${MAX_TIMER_ROUND}.`,
    );
  }
}

// The one invariant a persisted row can't hold on its own: a RUNNING timer
// without a startedAt has no anchor to count from, and a stopped one carrying
// a stale startedAt would resume from the wrong instant if it were ever read
// as running. Rehydration is where a bad row would enter, so it's checked here
// rather than only at the call sites that write it.
function validateRunState(state: TimerState, startedAt: Date | null): void {
  if (state === "RUNNING" && startedAt === null) {
    throw new ValidationError("A running timer must record when it started.");
  }

  if (state !== "RUNNING" && startedAt !== null) {
    throw new ValidationError("A stopped timer cannot have a start time.");
  }
}

function parseMode(mode: string): TimerMode {
  if (!isTimerMode(mode)) {
    throw new ValidationError(`Unknown timer mode: ${mode}.`);
  }

  return mode;
}

function parseState(state: string): TimerState {
  if (!isTimerState(state)) {
    throw new ValidationError(`Unknown timer state: ${state}.`);
  }

  return state;
}
