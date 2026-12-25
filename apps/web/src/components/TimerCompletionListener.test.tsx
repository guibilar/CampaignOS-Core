import { fireEvent, render } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { TimerCompletionListener } from "./TimerCompletionListener";
import { useCampaignTimers } from "../hooks/useCampaignTimers";
import {
  playTimerCompleteSound,
  primeTimerCompleteAudio,
} from "../lib/timerSound";

vi.mock("../hooks/useCampaignTimers", () => ({
  useCampaignTimers: vi.fn(),
}));

vi.mock("../lib/timerSound", () => ({
  playTimerCompleteSound: vi.fn(),
  primeTimerCompleteAudio: vi.fn(),
}));

// Every reading below is exact arithmetic against this instant — same
// convention as TimersWindow.test.tsx.
const NOW = Date.parse("2026-06-01T12:00:00.000Z");

interface TimerOverrides {
  id?: string;
  label?: string;
  mode?: "STOPWATCH" | "COUNTDOWN" | "ROUND";
  state?: "IDLE" | "RUNNING" | "PAUSED";
  durationSeconds?: number | null;
  elapsedSeconds?: number;
  startedAt?: string | null;
}

function timer(overrides: TimerOverrides = {}) {
  return {
    id: "timer-1",
    campaignId: "camp-1",
    label: "Ritual",
    mode: "COUNTDOWN" as const,
    state: "RUNNING" as const,
    durationSeconds: 60,
    elapsedSeconds: 0,
    startedAt: new Date(NOW).toISOString(),
    roundNumber: 1,
    visibleToPlayers: true,
    autoAdvanceTurn: false,
    serverNow: new Date(NOW).toISOString(),
    ...overrides,
  };
}

function setTimers(
  timers: ReturnType<typeof timer>[],
  serverNowMs: number,
  anchored = true,
): void {
  vi.mocked(useCampaignTimers).mockReturnValue({
    timers,
    serverNowMs,
    anchored,
    fetching: false,
    error: undefined,
    refetch: vi.fn(),
  } as never);
}

beforeEach(() => {
  vi.clearAllMocks();
});

describe("TimerCompletionListener", () => {
  it("chimes exactly once when a running countdown crosses zero, not again while it overruns", () => {
    setTimers([timer()], NOW + 50_000); // 10s left
    const { rerender } = render(
      <TimerCompletionListener campaignId="camp-1" />,
    );
    expect(playTimerCompleteSound).not.toHaveBeenCalled();

    setTimers([timer()], NOW + 61_000); // 1s past zero
    rerender(<TimerCompletionListener campaignId="camp-1" />);
    expect(playTimerCompleteSound).toHaveBeenCalledTimes(1);

    setTimers([timer()], NOW + 62_000); // still overrunning
    rerender(<TimerCompletionListener campaignId="camp-1" />);
    expect(playTimerCompleteSound).toHaveBeenCalledTimes(1);
  });

  it("stays silent for a timer that is already past zero on first observation", () => {
    // Page loaded mid-overrun: the expiry happened before this client was
    // here to hear it.
    setTimers([timer()], NOW + 70_000);
    const { rerender } = render(
      <TimerCompletionListener campaignId="camp-1" />,
    );

    setTimers([timer()], NOW + 71_000);
    rerender(<TimerCompletionListener campaignId="camp-1" />);

    expect(playTimerCompleteSound).not.toHaveBeenCalled();
  });

  // A device whose clock runs slow reads an overrun timer as not yet expired
  // until the offset lands; that first, uncorrected reading must not arm the
  // edge, or the corrected one chimes for an expiry that predates the page.
  it("ignores readings taken before the clock is anchored to the server", () => {
    setTimers([timer()], NOW + 50_000, false); // local clock: 10s left
    const { rerender } = render(
      <TimerCompletionListener campaignId="camp-1" />,
    );

    setTimers([timer()], NOW + 70_000, true); // corrected: long overrun
    rerender(<TimerCompletionListener campaignId="camp-1" />);

    expect(playTimerCompleteSound).not.toHaveBeenCalled();
  });

  it("re-arms after a reset and restart, chiming again on the next run", () => {
    setTimers([timer()], NOW + 50_000);
    const { rerender } = render(
      <TimerCompletionListener campaignId="camp-1" />,
    );

    setTimers([timer()], NOW + 61_000);
    rerender(<TimerCompletionListener campaignId="camp-1" />);
    expect(playTimerCompleteSound).toHaveBeenCalledTimes(1);

    // Reset: back to idle at zero elapsed.
    setTimers(
      [timer({ state: "IDLE", elapsedSeconds: 0, startedAt: null })],
      NOW + 70_000,
    );
    rerender(<TimerCompletionListener campaignId="camp-1" />);

    // Restarted, 10s in.
    const restartMs = NOW + 80_000;
    setTimers(
      [timer({ startedAt: new Date(restartMs).toISOString() })],
      restartMs + 10_000,
    );
    rerender(<TimerCompletionListener campaignId="camp-1" />);
    expect(playTimerCompleteSound).toHaveBeenCalledTimes(1);

    // ...and out the other side again.
    setTimers(
      [timer({ startedAt: new Date(restartMs).toISOString() })],
      restartMs + 61_000,
    );
    rerender(<TimerCompletionListener campaignId="camp-1" />);
    expect(playTimerCompleteSound).toHaveBeenCalledTimes(2);
  });

  it("chimes once, not twice, when two countdowns cross zero in the same tick", () => {
    const timers = [
      timer({ id: "timer-1", durationSeconds: 60 }),
      timer({ id: "timer-2", durationSeconds: 61 }),
    ];
    setTimers(timers, NOW + 50_000);
    const { rerender } = render(
      <TimerCompletionListener campaignId="camp-1" />,
    );

    setTimers(timers, NOW + 62_000); // both past their durations now
    rerender(<TimerCompletionListener campaignId="camp-1" />);

    expect(playTimerCompleteSound).toHaveBeenCalledTimes(1);
  });

  it("stays silent for a paused timer whose banked time exceeds its duration", () => {
    // A Storyteller editing a paused timer's duration below its elapsed
    // makes isExpired true without the clock ever moving — not a completion.
    setTimers([timer()], NOW + 50_000);
    const { rerender } = render(
      <TimerCompletionListener campaignId="camp-1" />,
    );

    setTimers(
      [timer({ state: "PAUSED", elapsedSeconds: 70, startedAt: null })],
      NOW + 55_000,
    );
    rerender(<TimerCompletionListener campaignId="camp-1" />);

    expect(playTimerCompleteSound).not.toHaveBeenCalled();
  });

  it("never chimes for a stopwatch, which has nothing to run out of", () => {
    const stopwatch = timer({ mode: "STOPWATCH", durationSeconds: null });
    setTimers([stopwatch], NOW + 50_000);
    const { rerender } = render(
      <TimerCompletionListener campaignId="camp-1" />,
    );

    setTimers([stopwatch], NOW + 3_600_000);
    rerender(<TimerCompletionListener campaignId="camp-1" />);

    expect(playTimerCompleteSound).not.toHaveBeenCalled();
  });

  it("primes the chime from any viewer's click, tap or key press, not only a timer control", () => {
    // Timer controls are writer-only, so a Player's chime was never
    // unlocked and Safari kept it silent. Every gesture asks; the helper
    // itself no-ops once the active style is unlocked.
    setTimers([timer()], NOW);
    const { unmount } = render(<TimerCompletionListener campaignId="camp-1" />);

    fireEvent.click(document.body);
    fireEvent.pointerUp(document.body);
    fireEvent.touchEnd(document.body);
    fireEvent.keyDown(document.body, { key: "a" });
    expect(primeTimerCompleteAudio).toHaveBeenCalledTimes(4);

    unmount();
    fireEvent.click(document.body);
    expect(primeTimerCompleteAudio).toHaveBeenCalledTimes(4);
  });

  // A touch pointerdown is not an activation browsers accept for audio, so
  // priming on it never unlocked the chime on phones.
  it("does not prime on a bare pointerdown", () => {
    setTimers([timer()], NOW);
    render(<TimerCompletionListener campaignId="camp-1" />);
    fireEvent.pointerDown(document.body);
    expect(primeTimerCompleteAudio).not.toHaveBeenCalled();
  });

  it("does not chime again when an expired timer is paused and resumed", () => {
    const at = (state: "RUNNING" | "PAUSED", elapsed: number, now: number) =>
      setTimers(
        [
          timer({
            state,
            elapsedSeconds: elapsed,
            startedAt:
              state === "RUNNING"
                ? new Date(NOW + elapsed * 1000).toISOString()
                : null,
          }),
        ],
        NOW + now * 1000,
      );
    const tree = () => <TimerCompletionListener campaignId="camp-1" />;

    at("RUNNING", 0, 50);
    const { rerender } = render(tree());
    at("RUNNING", 0, 61);
    rerender(tree());
    expect(playTimerCompleteSound).toHaveBeenCalledTimes(1);

    at("PAUSED", 65, 66);
    rerender(tree());
    at("RUNNING", 65, 66);
    rerender(tree());
    expect(playTimerCompleteSound).toHaveBeenCalledTimes(1);
  });

  it("stays silent when a paused timer shortened below its elapsed time is started", () => {
    const paused = { state: "PAUSED" as const, startedAt: null };
    const tree = () => <TimerCompletionListener campaignId="camp-1" />;

    setTimers([timer({ ...paused, elapsedSeconds: 30 })], NOW);
    const { rerender } = render(tree());
    setTimers(
      [timer({ ...paused, elapsedSeconds: 30, durationSeconds: 20 })],
      NOW,
    );
    rerender(tree());
    setTimers([timer({ elapsedSeconds: 30, durationSeconds: 20 })], NOW + 1000);
    rerender(tree());

    expect(playTimerCompleteSound).not.toHaveBeenCalled();
  });
});
