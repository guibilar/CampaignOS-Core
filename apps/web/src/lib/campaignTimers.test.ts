import { describe, expect, it } from "vitest";
import type { CampaignTimerView } from "./campaignTimers";
import {
  displaySecondsAt,
  elapsedSecondsAt,
  findRoundTimer,
  isExpired,
  mergeTimerOverrides,
  pickMostUrgent,
  progressAt,
  remainingSecondsAt,
  serverOffsetMs,
  urgencyAt,
} from "./campaignTimers";

const T0 = Date.parse("2026-01-01T12:00:00.000Z");
const at = (seconds: number) => T0 + seconds * 1000;

function timer(overrides: Partial<CampaignTimerView> = {}): CampaignTimerView {
  return {
    id: "timer-1",
    campaignId: "campaign-1",
    label: "Ritual",
    mode: "COUNTDOWN",
    state: "IDLE",
    durationSeconds: 60,
    elapsedSeconds: 0,
    startedAt: null,
    roundNumber: 1,
    visibleToPlayers: true,
    autoAdvanceTurn: false,
    serverNow: new Date(T0).toISOString(),
    ...overrides,
  };
}

const running = (overrides: Partial<CampaignTimerView> = {}) =>
  timer({
    state: "RUNNING",
    startedAt: new Date(T0).toISOString(),
    ...overrides,
  });

describe("serverOffsetMs", () => {
  it("measures how far the local clock trails the server", () => {
    // Device clock is 40s behind the server.
    expect(serverOffsetMs(new Date(T0).toISOString(), T0 - 40_000)).toBe(
      40_000,
    );
  });

  it("is negative when the device clock runs fast", () => {
    expect(serverOffsetMs(new Date(T0).toISOString(), T0 + 5_000)).toBe(-5_000);
  });

  it("falls back to no correction on an unparseable timestamp", () => {
    // Better a slightly-off clock than NaN poisoning every later reading.
    expect(serverOffsetMs("not a date", T0)).toBe(0);
  });
});

describe("elapsedSecondsAt", () => {
  it("reports only banked time while stopped", () => {
    expect(elapsedSecondsAt(timer({ elapsedSeconds: 12 }), at(500))).toBe(12);
  });

  it("counts from startedAt while running", () => {
    expect(elapsedSecondsAt(running(), at(30))).toBe(30);
  });

  it("adds the live run on top of banked time", () => {
    expect(elapsedSecondsAt(running({ elapsedSeconds: 10 }), at(5))).toBe(15);
  });

  it("never goes below what is banked if the clock jumps backwards", () => {
    expect(elapsedSecondsAt(running({ elapsedSeconds: 20 }), at(-5))).toBe(20);
  });

  it("falls back to banked time when startedAt is unparseable", () => {
    expect(
      elapsedSecondsAt(
        timer({ state: "RUNNING", startedAt: "nonsense", elapsedSeconds: 7 }),
        at(50),
      ),
    ).toBe(7);
  });
});

describe("remaining, display and expiry", () => {
  it("counts a countdown down", () => {
    expect(remainingSecondsAt(running({ durationSeconds: 60 }), at(20))).toBe(
      40,
    );
  });

  it("has no remaining time on a stopwatch", () => {
    const stopwatch = running({ mode: "STOPWATCH", durationSeconds: null });

    expect(remainingSecondsAt(stopwatch, at(20))).toBeNull();
    expect(isExpired(stopwatch, at(99_999))).toBe(false);
  });

  it("expires exactly at zero, not after", () => {
    const countdown = running({ durationSeconds: 60 });

    expect(isExpired(countdown, at(59))).toBe(false);
    expect(isExpired(countdown, at(60))).toBe(true);
  });

  it("displays remaining for a countdown and elapsed for a stopwatch", () => {
    expect(displaySecondsAt(running({ durationSeconds: 60 }), at(20))).toBe(40);
    expect(
      displaySecondsAt(
        running({ mode: "STOPWATCH", durationSeconds: null }),
        at(20),
      ),
    ).toBe(20);
  });
});

describe("progressAt", () => {
  it("is a 0..1 fraction of the countdown consumed", () => {
    expect(progressAt(running({ durationSeconds: 60 }), at(15))).toBe(0.25);
  });

  it("clamps at 1 past the deadline", () => {
    expect(progressAt(running({ durationSeconds: 60 }), at(90))).toBe(1);
  });

  it("is null for a stopwatch", () => {
    expect(
      progressAt(running({ mode: "STOPWATCH", durationSeconds: null }), at(15)),
    ).toBeNull();
  });
});

describe("urgencyAt", () => {
  it("walks a long countdown down the gauge ramp", () => {
    const countdown = running({ durationSeconds: 600 });

    expect(urgencyAt(countdown, at(0))).toBe("healthy");
    expect(urgencyAt(countdown, at(500))).toBe("wounded");
    expect(urgencyAt(countdown, at(560))).toBe("critical");
    expect(urgencyAt(countdown, at(600))).toBe("expired");
  });

  it("uses the absolute floor for a short turn clock", () => {
    // A 20s clock is 50% remaining at 10s — the fraction thresholds alone
    // would call that healthy, which is wrong for a turn about to lapse.
    const turnClock = running({ mode: "ROUND", durationSeconds: 20 });

    expect(urgencyAt(turnClock, at(10))).toBe("critical");
  });

  it("never reports a stopwatch as running out", () => {
    expect(
      urgencyAt(
        running({ mode: "STOPWATCH", durationSeconds: null }),
        at(9999),
      ),
    ).toBe("healthy");
  });
});

describe("pickMostUrgent", () => {
  it("returns null when nothing is running", () => {
    expect(
      pickMostUrgent([timer(), timer({ state: "PAUSED" })], at(0)),
    ).toBeNull();
  });

  it("prefers the countdown nearest its end", () => {
    const far = running({ id: "far", durationSeconds: 600 });
    const near = running({ id: "near", durationSeconds: 30 });

    expect(pickMostUrgent([far, near], at(10))?.id).toBe("near");
  });

  it("prefers any countdown over a stopwatch", () => {
    const stopwatch = running({
      id: "session",
      mode: "STOPWATCH",
      durationSeconds: null,
    });
    const countdown = running({ id: "ritual", durationSeconds: 3600 });

    expect(pickMostUrgent([stopwatch, countdown], at(10))?.id).toBe("ritual");
  });

  it("falls back to the longest-running stopwatch", () => {
    const younger = running({
      id: "younger",
      mode: "STOPWATCH",
      durationSeconds: null,
    });
    const older = running({
      id: "older",
      mode: "STOPWATCH",
      durationSeconds: null,
      elapsedSeconds: 900,
    });

    expect(pickMostUrgent([younger, older], at(10))?.id).toBe("older");
  });

  it("ignores stopped timers even when they are the most urgent-looking", () => {
    const stopped = timer({ id: "stopped", durationSeconds: 5 });
    const live = running({ id: "live", durationSeconds: 600 });

    expect(pickMostUrgent([stopped, live], at(0))?.id).toBe("live");
  });
});

describe("findRoundTimer", () => {
  it("finds the campaign's round clock", () => {
    const round = timer({ id: "round", mode: "ROUND" });

    expect(findRoundTimer([timer(), round])?.id).toBe("round");
  });

  it("returns null when the campaign has none", () => {
    expect(findRoundTimer([timer()])).toBeNull();
  });
});

describe("mergeTimerOverrides", () => {
  it("folds live events over the query, appending timers created since", () => {
    const paused = timer({ state: "PAUSED" });
    const created = timer({ id: "timer-2" });

    expect(
      mergeTimerOverrides([timer()], { "timer-1": paused, "timer-2": created }),
    ).toEqual([paused, created]);
  });

  it("drops a timer an event deleted or hid", () => {
    expect(mergeTimerOverrides([timer()], { "timer-1": null })).toEqual([]);
  });

  it("lets a reconnect re-read win over events received before the drop", () => {
    const staleRunning = running();
    const overrides = {
      "timer-1": staleRunning,
      "timer-2": timer({ id: "timer-2" }),
    };
    // While offline the Storyteller paused timer-1 and deleted timer-2.
    const reread = [timer({ state: "PAUSED" })];

    expect(mergeTimerOverrides(reread, overrides, overrides)).toEqual(reread);
  });

  it("still applies an event that arrives after the reconnect", () => {
    const before = running();
    const after = timer({ state: "PAUSED", elapsedSeconds: 30 });

    expect(
      mergeTimerOverrides(
        [before],
        { "timer-1": after },
        { "timer-1": before },
      ),
    ).toEqual([after]);
  });

  // A viewer demoted mid-session gets no DELETED for the timers their new
  // role may not see — the server drops those events for them — so a fresh
  // query that omits a timer is the only signal it is gone for them.
  it("drops an override a fresh query no longer lists", () => {
    const hidden = timer({
      id: "timer-2",
      serverNow: new Date(at(-60)).toISOString(),
    });

    expect(
      mergeTimerOverrides([timer()], { "timer-2": hidden }, {}, at(0)),
    ).toEqual([timer()]);
  });

  it("keeps a timer created after the fresh query was answered", () => {
    const created = timer({
      id: "timer-2",
      serverNow: new Date(at(5)).toISOString(),
    });

    expect(
      mergeTimerOverrides([timer()], { "timer-2": created }, {}, at(0)),
    ).toEqual([timer(), created]);
  });
});
