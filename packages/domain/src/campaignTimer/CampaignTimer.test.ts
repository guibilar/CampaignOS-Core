import { describe, expect, it } from "vitest";
import { CampaignTimer } from "./CampaignTimer";
import { CampaignTimerId } from "./CampaignTimerId";

const CAMPAIGN_ID = "campaign-1";

// Fixed instants, so every assertion below is exact arithmetic rather than
// something that drifts with how long the test took to run. This is the whole
// reason the aggregate takes `now` instead of calling `new Date()` itself.
const T0 = new Date("2026-01-01T12:00:00.000Z");
const at = (seconds: number) => new Date(T0.getTime() + seconds * 1000);

function stopwatch() {
  return CampaignTimer.create({
    campaignId: CAMPAIGN_ID,
    label: "Session length",
    mode: "STOPWATCH",
  });
}

function countdown(durationSeconds = 60) {
  return CampaignTimer.create({
    campaignId: CAMPAIGN_ID,
    label: "Ritual",
    mode: "COUNTDOWN",
    durationSeconds,
  });
}

function roundClock(durationSeconds = 30) {
  return CampaignTimer.create({
    campaignId: CAMPAIGN_ID,
    label: "Turn clock",
    mode: "ROUND",
    durationSeconds,
  });
}

describe("CampaignTimer.create", () => {
  it("starts idle at zero on round 1, visible to players", () => {
    const timer = stopwatch();

    expect(timer.State).toBe("IDLE");
    expect(timer.ElapsedSeconds).toBe(0);
    expect(timer.StartedAt).toBeNull();
    expect(timer.RoundNumber).toBe(1);
    expect(timer.VisibleToPlayers).toBe(true);
  });

  it("trims the label", () => {
    const timer = CampaignTimer.create({
      campaignId: CAMPAIGN_ID,
      label: "  Break  ",
      mode: "STOPWATCH",
    });

    expect(timer.Label).toBe("Break");
  });

  it("rejects an empty label", () => {
    expect(() =>
      CampaignTimer.create({
        campaignId: CAMPAIGN_ID,
        label: "   ",
        mode: "STOPWATCH",
      }),
    ).toThrow("Timer label cannot be empty.");
  });

  it("drops a duration handed to a stopwatch rather than rejecting it", () => {
    const timer = CampaignTimer.create({
      campaignId: CAMPAIGN_ID,
      label: "Session length",
      mode: "STOPWATCH",
      durationSeconds: 300,
    });

    expect(timer.DurationSeconds).toBeNull();
  });

  it.each([
    ["COUNTDOWN" as const, null],
    ["COUNTDOWN" as const, 0],
    ["COUNTDOWN" as const, -5],
    ["COUNTDOWN" as const, 1.5],
    ["ROUND" as const, null],
    ["ROUND" as const, 86_401],
  ])("rejects %s with a duration of %s", (mode, durationSeconds) => {
    expect(() =>
      CampaignTimer.create({
        campaignId: CAMPAIGN_ID,
        label: "Bad",
        mode,
        durationSeconds,
      }),
    ).toThrow(/countdown needs a whole number of seconds/);
  });
});

describe("elapsed and remaining derivation", () => {
  it("reports only banked time while stopped", () => {
    const timer = stopwatch();

    expect(timer.elapsedSecondsAt(at(90))).toBe(0);
  });

  it("counts from startedAt while running", () => {
    const timer = stopwatch();
    timer.start(T0);

    expect(timer.elapsedSecondsAt(at(12))).toBe(12);
  });

  it("adds the live run on top of previously banked time", () => {
    const timer = stopwatch();
    timer.start(T0);
    timer.pause(at(10));
    timer.start(at(100));

    expect(timer.elapsedSecondsAt(at(105))).toBe(15);
  });

  it("never reports less than what is banked when the clock goes backwards", () => {
    const timer = stopwatch();
    timer.start(T0);
    timer.pause(at(20));
    timer.start(at(100));

    // An NTP correction between the start write and this read.
    expect(timer.elapsedSecondsAt(at(95))).toBe(20);
  });

  it("has no remaining time or expiry on a stopwatch", () => {
    const timer = stopwatch();
    timer.start(T0);

    expect(timer.remainingSecondsAt(at(10_000))).toBeNull();
    expect(timer.isExpiredAt(at(10_000))).toBe(false);
  });

  it("counts a countdown down and expires at zero", () => {
    const timer = countdown(60);
    timer.start(T0);

    expect(timer.remainingSecondsAt(at(20))).toBe(40);
    expect(timer.isExpiredAt(at(59))).toBe(false);
    expect(timer.isExpiredAt(at(60))).toBe(true);
    expect(timer.remainingSecondsAt(at(75))).toBe(-15);
  });
});

describe("start / pause / reset", () => {
  it("re-starting a running timer is a no-op, not a restart", () => {
    const timer = countdown();
    timer.start(T0);
    timer.start(at(30));

    // Had the second start won, this would read 0 rather than 30.
    expect(timer.elapsedSecondsAt(at(30))).toBe(30);
  });

  it("pausing banks the run and clears startedAt", () => {
    const timer = countdown();
    timer.start(T0);
    timer.pause(at(25));

    expect(timer.State).toBe("PAUSED");
    expect(timer.ElapsedSeconds).toBe(25);
    expect(timer.StartedAt).toBeNull();
    expect(timer.elapsedSecondsAt(at(9_999))).toBe(25);
  });

  it("banks a pause at millisecond resolution", () => {
    const timer = countdown();
    timer.start(T0);
    timer.pause(new Date(T0.getTime() + 25_600));

    expect(timer.ElapsedSeconds).toBe(25.6);
  });

  // Rounding every pause to a whole second meant a stopwatch started and
  // paused within half a second banked nothing, and each cycle drifted.
  it("does not drift across quick pause/resume cycles", () => {
    const timer = stopwatch();
    let now = T0.getTime();
    for (let cycle = 0; cycle < 10; cycle += 1) {
      timer.start(new Date(now));
      now += 400;
      timer.pause(new Date(now));
    }

    expect(timer.ElapsedSeconds).toBeCloseTo(4, 6);
  });

  it("pausing a timer that is not running is a no-op", () => {
    const timer = countdown();
    timer.pause(at(10));

    expect(timer.State).toBe("IDLE");
    expect(timer.ElapsedSeconds).toBe(0);
  });

  it("reset returns to idle at zero on round 1", () => {
    const timer = roundClock();
    timer.start(T0);
    timer.advanceRound(at(30));
    timer.reset();

    expect(timer.State).toBe("IDLE");
    expect(timer.ElapsedSeconds).toBe(0);
    expect(timer.StartedAt).toBeNull();
    expect(timer.RoundNumber).toBe(1);
  });
});

describe("advanceRound", () => {
  it("increments the round and restarts a running clock from that instant", () => {
    const timer = roundClock(30);
    timer.start(T0);
    timer.advanceRound(at(18));

    expect(timer.RoundNumber).toBe(2);
    expect(timer.State).toBe("RUNNING");
    expect(timer.elapsedSecondsAt(at(23))).toBe(5);
  });

  // Two of one Storyteller's devices see the same expiry. The first restarts the
  // clock; the second, still holding the run it saw, must not restart it again.
  it("is a no-op when the clock was restarted since the caller read it", () => {
    const timer = roundClock(30);
    timer.start(T0);
    const seenStartedAt = timer.StartedAt;

    expect(timer.advanceRound(at(30), 1, seenStartedAt)).toBe(true);
    expect(timer.advanceRound(at(31), 1, seenStartedAt)).toBe(false);

    expect(timer.StartedAt).toEqual(at(30));
    expect(timer.elapsedSecondsAt(at(31))).toBe(1);
  });

  it("accepts an explicit round so a combat system can mirror its own count", () => {
    const timer = roundClock();
    timer.advanceRound(T0, 7);

    expect(timer.RoundNumber).toBe(7);
  });

  it("leaves a stopped clock stopped rather than auto-starting it", () => {
    const timer = roundClock();
    timer.advanceRound(T0);

    expect(timer.RoundNumber).toBe(2);
    expect(timer.State).toBe("IDLE");
    expect(timer.StartedAt).toBeNull();
  });

  it("rejects a round below 1", () => {
    const timer = roundClock();

    expect(() => timer.advanceRound(T0, 0)).toThrow(
      /combat round must be a whole number/,
    );
  });

  it("rejects advancing a timer that is not a round clock", () => {
    const timer = countdown();

    expect(() => timer.advanceRound(T0)).toThrow(
      "Only a round-clock timer tracks combat rounds.",
    );
  });
});

describe("changeMode", () => {
  it("keeps the existing duration when none is supplied", () => {
    const timer = countdown(90);
    timer.changeMode("ROUND");

    expect(timer.Mode).toBe("ROUND");
    expect(timer.DurationSeconds).toBe(90);
  });

  it("clears the duration when becoming a stopwatch", () => {
    const timer = countdown(90);
    timer.changeMode("STOPWATCH");

    expect(timer.DurationSeconds).toBeNull();
  });

  it("rejects becoming a countdown with no duration to count", () => {
    const timer = stopwatch();

    expect(() => timer.changeMode("COUNTDOWN")).toThrow(
      /countdown needs a whole number of seconds/,
    );
  });

  it("drops the round number when leaving round mode", () => {
    const timer = roundClock();
    timer.advanceRound(T0, 5);
    timer.changeMode("COUNTDOWN");

    expect(timer.RoundNumber).toBe(1);
  });
});

describe("rehydrate", () => {
  const base = {
    id: CampaignTimerId.create(),
    campaignId: CAMPAIGN_ID,
    label: "Ritual",
    mode: "COUNTDOWN",
    state: "PAUSED",
    durationSeconds: 60,
    elapsedSeconds: 12,
    startedAt: null,
    roundNumber: 1,
    visibleToPlayers: true,
    createdAt: T0,
    updatedAt: T0,
  };

  it("round-trips a stopped timer", () => {
    const timer = CampaignTimer.rehydrate(base);

    expect(timer.State).toBe("PAUSED");
    expect(timer.elapsedSecondsAt(at(500))).toBe(12);
  });

  it("rejects a running row with no start time to count from", () => {
    expect(() =>
      CampaignTimer.rehydrate({ ...base, state: "RUNNING", startedAt: null }),
    ).toThrow("A running timer must record when it started.");
  });

  it("rejects a stopped row carrying a stale start time", () => {
    expect(() =>
      CampaignTimer.rehydrate({ ...base, state: "PAUSED", startedAt: T0 }),
    ).toThrow("A stopped timer cannot have a start time.");
  });

  it("rejects an unknown mode or state", () => {
    expect(() => CampaignTimer.rehydrate({ ...base, mode: "SUNDIAL" })).toThrow(
      "Unknown timer mode: SUNDIAL.",
    );
    expect(() =>
      CampaignTimer.rehydrate({ ...base, state: "SNOOZING" }),
    ).toThrow("Unknown timer state: SNOOZING.");
  });
});

describe("CampaignTimer.autoAdvanceTurn", () => {
  function roundClock(autoAdvanceTurn = false): CampaignTimer {
    return CampaignTimer.create({
      campaignId: "campaign-1",
      label: "Shot clock",
      mode: "ROUND",
      durationSeconds: 30,
      autoAdvanceTurn,
    });
  }

  /**
   * False, where `visibleToPlayers` on the same aggregate defaults true. A
   * clock the table can read is furniture; a clock that moves the turn on by
   * itself is a strong opinion about how a table plays, and a table that wants
   * it will say so.
   */
  it("is off by default", () => {
    expect(roundClock().AutoAdvanceTurn).toBe(false);
  });

  it("can be created on and toggled", () => {
    const timer = roundClock(true);
    expect(timer.AutoAdvanceTurn).toBe(true);

    timer.setAutoAdvanceTurn(false);
    expect(timer.AutoAdvanceTurn).toBe(false);
  });

  it.each(["STOPWATCH", "COUNTDOWN"] as const)(
    "is forced off when created on a %s",
    (mode) => {
      const timer = CampaignTimer.create({
        campaignId: "campaign-1",
        label: "Ritual",
        mode,
        durationSeconds: mode === "COUNTDOWN" ? 60 : null,
        autoAdvanceTurn: true,
      });

      expect(timer.AutoAdvanceTurn).toBe(false);
    },
  );

  // Refused rather than stored and ignored: a setting that silently does
  // nothing is one a table believes is working, and this one's failure mode is
  // a combat that does not advance when everyone expects it to.
  it("refuses to be turned on outside ROUND mode", () => {
    const timer = CampaignTimer.create({
      campaignId: "campaign-1",
      label: "Ritual",
      mode: "COUNTDOWN",
      durationSeconds: 60,
    });

    expect(() => timer.setAutoAdvanceTurn(true)).toThrow(
      /only a round-clock timer/i,
    );
  });

  /**
   * Cleared on the way out of ROUND, like the round number is. Without this a
   * stopwatch flipped back to ROUND months later would silently start driving
   * the table's combat off a setting nobody remembers making.
   */
  it("is cleared when the timer is retargeted away from ROUND", () => {
    const timer = roundClock(true);

    timer.changeMode("STOPWATCH");

    expect(timer.AutoAdvanceTurn).toBe(false);
  });

  it("does not come back on its own when ROUND is restored", () => {
    const timer = roundClock(true);

    timer.changeMode("STOPWATCH");
    timer.changeMode("ROUND", 30);

    expect(timer.AutoAdvanceTurn).toBe(false);
  });
});
