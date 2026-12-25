import {
  CampaignTimer,
  CampaignTimerId,
  CampaignTimerRepository,
  NotFoundError,
  TimerMode,
} from "@campaignos/domain";

export interface CreateCampaignTimerDto {
  campaignId: string;
  label: string;
  mode: TimerMode;
  durationSeconds?: number | null;
  visibleToPlayers?: boolean;
  autoAdvanceTurn?: boolean;
}

export interface UpdateCampaignTimerDto {
  id: string;
  label?: string;
  mode?: TimerMode;
  durationSeconds?: number | null;
  visibleToPlayers?: boolean;
  autoAdvanceTurn?: boolean;
}

/**
 * Timer use cases. Thin by design — every rule about what a timer may do
 * lives in the `CampaignTimer` aggregate; this layer only loads, calls, and
 * saves.
 *
 * Every method that changes a running clock takes `now` from the caller
 * rather than reading `new Date()` here. That keeps one instant shared across
 * a whole request (a start that also stamps `startedAt` and computes a
 * response can't disagree with itself by a millisecond) and lets the tests
 * assert exact arithmetic without fake timers.
 *
 * `now` may also be a clock function, read once inside the row lock. That is
 * what the resolvers pass: an instant taken before the lock wait would bank a
 * pause or stamp a start from before the state it is changing was committed —
 * the ordering the soundscape's `transition` already gets right.
 */
export type TimerClock = Date | (() => Date);

/**
 * What a change did: the timer as saved, plus whether players could see it
 * just before — read inside the same row lock the change ran under.
 *
 * The resolver publishes with `wasVisibleToPlayers` to decide whether a
 * timer hidden by this change must be sent to players as DELETED. Read
 * outside the lock (off a `getTimer` taken before the wait), a hide that
 * queued behind a concurrent unhide saw the pre-unhide `false`, so players —
 * who had just been sent the unhidden timer — were never told it went away.
 */
export interface TimerChange {
  timer: CampaignTimer;
  wasVisibleToPlayers: boolean;
}

function readClock(now: TimerClock): Date {
  return typeof now === "function" ? now() : now;
}

export class CampaignTimerService {
  constructor(private readonly repository: CampaignTimerRepository) {}

  async listTimers(campaignId: string): Promise<CampaignTimer[]> {
    return this.repository.findByCampaign(campaignId);
  }

  async getTimer(id: string): Promise<CampaignTimer> {
    const timer = await this.repository.findById(
      CampaignTimerId.fromString(id),
    );

    if (!timer) {
      throw new NotFoundError("Timer not found.");
    }

    return timer;
  }

  async findRoundTimer(campaignId: string): Promise<CampaignTimer | null> {
    return this.repository.findRoundTimerByCampaign(campaignId);
  }

  async createTimer(dto: CreateCampaignTimerDto): Promise<CampaignTimer> {
    const timer = CampaignTimer.create(dto);

    await this.repository.create(timer);

    return timer;
  }

  async updateTimer(dto: UpdateCampaignTimerDto): Promise<TimerChange> {
    return this.modify(dto.id, (timer) => {
      if (dto.label !== undefined) {
        timer.rename(dto.label);
      }

      // Mode and duration go through one call rather than two: changing to
      // COUNTDOWN needs the incoming duration in the same breath, and setting a
      // duration on what is about to stop being a countdown would throw on the
      // way past. `changeMode` keeps the current duration when none is given.
      if (dto.mode !== undefined) {
        timer.changeMode(dto.mode, dto.durationSeconds);
      } else if (dto.durationSeconds !== undefined) {
        timer.setDuration(dto.durationSeconds);
      }

      if (dto.visibleToPlayers !== undefined) {
        timer.setVisibleToPlayers(dto.visibleToPlayers);
      }

      // After any changeMode above, deliberately: retargeting to ROUND and
      // turning auto-advance on in the same call has to work, and the aggregate
      // refuses the setting on a non-ROUND timer.
      if (dto.autoAdvanceTurn !== undefined) {
        timer.setAutoAdvanceTurn(dto.autoAdvanceTurn);
      }
    });
  }

  async deleteTimer(id: string): Promise<CampaignTimer> {
    // The row as deleted, not one read beforehand: a timer hidden or revealed
    // in between would announce its end to the wrong people.
    // Returned, not discarded: the resolver needs the timer's campaignId to
    // publish the deletion, and its visibleToPlayers to decide who hears it.
    return this.repository.delete(CampaignTimerId.fromString(id));
  }

  async startTimer(id: string, now: TimerClock): Promise<TimerChange> {
    return this.modify(id, (timer) => timer.start(readClock(now)));
  }

  async pauseTimer(id: string, now: TimerClock): Promise<TimerChange> {
    return this.modify(id, (timer) => timer.pause(readClock(now)));
  }

  async resetTimer(id: string): Promise<TimerChange> {
    return this.modify(id, (timer) => timer.reset());
  }

  async advanceRound(
    id: string,
    now: TimerClock,
    round?: number,
    expectedStartedAt?: Date | null,
  ): Promise<TimerChange> {
    return this.modify(id, (timer) => {
      timer.advanceRound(readClock(now), round, expectedStartedAt);
    });
  }

  // Every read-modify-write goes through the repository's serialized modify:
  // two concurrent round advances (or a start racing a pause) must both land.
  private async modify(
    id: string,
    mutate: (timer: CampaignTimer) => void,
  ): Promise<TimerChange> {
    // Captured inside the repository's lock, on the state this change is
    // actually applied to — see TimerChange.
    let wasVisibleToPlayers: boolean | undefined;

    const timer = await this.repository.modify(
      CampaignTimerId.fromString(id),
      (locked) => {
        wasVisibleToPlayers = locked.VisibleToPlayers;
        mutate(locked);
      },
    );

    if (!timer || wasVisibleToPlayers === undefined) {
      throw new NotFoundError("Timer not found.");
    }

    return { timer, wasVisibleToPlayers };
  }
}
