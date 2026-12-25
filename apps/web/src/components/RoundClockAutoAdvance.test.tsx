import { render, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { useMutation } from "urql";

import { RoundClockAutoAdvance } from "./RoundClockAutoAdvance";
import { useCampaignRole } from "../hooks/useCampaignRole";
import { useCampaignTimers } from "../hooks/useCampaignTimers";
import { useCombatStateJson } from "../hooks/useCombatStateJson";
import {
  AdvanceCampaignTimerRoundDocument,
  MutatePluginStateDocument,
} from "../gql/graphql";

vi.mock("urql", async (importOriginal) => {
  const actual = await importOriginal<typeof import("urql")>();
  return { ...actual, useMutation: vi.fn() };
});

vi.mock("../hooks/useCampaignTimers", () => ({
  useCampaignTimers: vi.fn(),
}));

vi.mock("../hooks/useCampaignRole", () => ({
  useCampaignRole: vi.fn(),
}));

vi.mock("../hooks/useCombatStateJson", () => ({
  useCombatStateJson: vi.fn(),
}));

// Exact arithmetic against one instant, the convention every timer test here
// follows.
const NOW = Date.parse("2026-06-01T12:00:00.000Z");

function roundTimer(overrides: Record<string, unknown> = {}) {
  return {
    id: "timer-1",
    campaignId: "camp-1",
    label: "Shot clock",
    mode: "ROUND" as const,
    state: "RUNNING" as const,
    durationSeconds: 30,
    elapsedSeconds: 0,
    startedAt: new Date(NOW).toISOString(),
    roundNumber: 2,
    visibleToPlayers: true,
    autoAdvanceTurn: true,
    serverNow: new Date(NOW).toISOString(),
    ...overrides,
  };
}

/** An encounter blob with `combatantId` up, in round `round`. */
function encounter(round: number, combatantId: string): string {
  return JSON.stringify({
    id: "enc-1",
    campaignId: "camp-1",
    round,
    currentIndex: 0,
    participants: [{ combatantId }, { combatantId: "other" }],
  });
}

function setTimers(
  timers: unknown[],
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

interface SetupOptions {
  isWriter?: boolean;
  stateJson?: string | null;
  // What the advanceTurn mutation reports back — the encounter as it stands
  // after the server decided whether to move.
  resultJson?: string | null;
}

function setup({
  isWriter = true,
  stateJson = encounter(2, "combatant-1"),
  resultJson = encounter(2, "other"),
}: SetupOptions = {}) {
  vi.mocked(useCampaignRole).mockReturnValue({ isWriter } as never);
  vi.mocked(useCombatStateJson).mockReturnValue({
    stateJson,
    fetching: false,
    error: undefined,
    refetch: vi.fn(),
    lastEvent: undefined,
  });

  const mutatePluginState = vi.fn().mockResolvedValue({
    data: { mutatePluginState: { state: resultJson } },
  });
  const advanceTimerRound = vi.fn().mockResolvedValue({ data: {} });

  vi.mocked(useMutation).mockImplementation(((document: unknown) => {
    const idle = { fetching: false, error: undefined, stale: false };
    if (document === MutatePluginStateDocument)
      return [idle, mutatePluginState];
    if (document === AdvanceCampaignTimerRoundDocument)
      return [idle, advanceTimerRound];
    throw new Error("Unexpected mutation in test");
  }) as never);

  return { mutatePluginState, advanceTimerRound };
}

/**
 * Renders the listener with the clock still running, then re-renders it past
 * zero — the false→true edge is the whole trigger, so a single render at an
 * already-expired clock must never fire.
 */
function crossZero(timerOverrides: Record<string, unknown> = {}) {
  setTimers([roundTimer(timerOverrides)], NOW + 10_000);
  const view = render(
    <RoundClockAutoAdvance campaignId="camp-1" systemId="lanternfall" />,
  );

  setTimers([roundTimer(timerOverrides)], NOW + 31_000);
  view.rerender(
    <RoundClockAutoAdvance campaignId="camp-1" systemId="lanternfall" />,
  );

  return view;
}

beforeEach(() => {
  vi.clearAllMocks();
});

// The "does nothing" cases assert straight after render with no wait: the
// listener's effect runs inside render's act(), and the advance it would send
// is issued synchronously at the top of that effect (before its first await),
// so a call that has not happened by then never will.
describe("RoundClockAutoAdvance", () => {
  it("advances the turn when the clock crosses zero", async () => {
    const { mutatePluginState } = setup();

    crossZero();

    await waitFor(() => expect(mutatePluginState).toHaveBeenCalled());
    const args = JSON.parse(mutatePluginState.mock.calls[0][0].argsJson);
    // It names the turn it believes it is ending — the compare half of the
    // server's compare-and-swap.
    expect(args).toEqual({
      expectedRound: 2,
      expectedCombatantId: "combatant-1",
    });
  });

  // A slow device loading mid-overrun: its uncorrected first reading says the
  // clock still has time; the corrected one says it ran out long ago. That
  // is not a crossing this client saw, and must not advance the table.
  it("does not advance on the correction of an unanchored first reading", () => {
    const { mutatePluginState } = setup();
    setTimers([roundTimer()], NOW + 10_000, false);
    const view = render(
      <RoundClockAutoAdvance campaignId="camp-1" systemId="lanternfall" />,
    );
    setTimers([roundTimer()], NOW + 31_000, true);
    view.rerender(
      <RoundClockAutoAdvance campaignId="camp-1" systemId="lanternfall" />,
    );
    expect(mutatePluginState).not.toHaveBeenCalled();
  });

  it("restarts the shot clock on the round the encounter reports", async () => {
    const { advanceTimerRound } = setup({ resultJson: encounter(3, "other") });

    crossZero();

    await waitFor(() =>
      expect(advanceTimerRound).toHaveBeenCalledWith({
        id: "timer-1",
        round: 3,
        expectedStartedAt: new Date(NOW).toISOString(),
      }),
    );
  });

  // The lost race the encounter check cannot see: when another device won
  // the turn advance, the handler returns the encounter as the winner left
  // it — the same "next turn" this client would have produced. Only the
  // timer's own run tells them apart, so the restart is conditional on the
  // run this client saw expire.
  it("makes the clock restart conditional on the run it saw expire", async () => {
    const { advanceTimerRound } = setup({ resultJson: encounter(2, "other") });

    crossZero();

    await waitFor(() => expect(advanceTimerRound).toHaveBeenCalled());
    expect(advanceTimerRound.mock.calls[0][0]).toMatchObject({
      expectedStartedAt: new Date(NOW).toISOString(),
    });
  });

  /**
   * The race this feature can most easily lose. Every connected client derives
   * the same expiry from the same server clock, so a player's browser would
   * otherwise advance the Storyteller's combat.
   */
  it("does nothing for a viewer who cannot manage timers", async () => {
    const { mutatePluginState } = setup({ isWriter: false });

    crossZero();

    expect(mutatePluginState).not.toHaveBeenCalled();
  });

  it("does nothing when the setting is off", async () => {
    const { mutatePluginState } = setup();

    crossZero({ autoAdvanceTurn: false });

    expect(mutatePluginState).not.toHaveBeenCalled();
  });

  // A page loaded mid-overrun must not fire for something that ran out before
  // the user arrived — `undefined` (never observed) is distinct from `false`.
  it("does not fire on a first render that is already past zero", async () => {
    const { mutatePluginState } = setup();

    setTimers([roundTimer()], NOW + 31_000);
    render(
      <RoundClockAutoAdvance campaignId="camp-1" systemId="lanternfall" />,
    );

    expect(mutatePluginState).not.toHaveBeenCalled();
  });

  // isExpired reads banked elapsed time too, so a paused clock whose duration
  // was edited below its elapsed would otherwise "expire" without ticking.
  it("does not fire for a paused clock", async () => {
    const { mutatePluginState } = setup();

    crossZero({ state: "PAUSED", elapsedSeconds: 45, startedAt: null });

    expect(mutatePluginState).not.toHaveBeenCalled();
  });

  it("does not end a second turn when an expired clock is paused and resumed", async () => {
    const { mutatePluginState } = setup();
    const view = crossZero();
    await waitFor(() => expect(mutatePluginState).toHaveBeenCalledTimes(1));

    for (const state of ["PAUSED", "RUNNING"] as const) {
      setTimers(
        [
          roundTimer({
            state,
            elapsedSeconds: 35,
            startedAt:
              state === "RUNNING" ? new Date(NOW + 40_000).toISOString() : null,
          }),
        ],
        NOW + 40_000,
      );
      view.rerender(
        <RoundClockAutoAdvance campaignId="camp-1" systemId="lanternfall" />,
      );
    }

    expect(mutatePluginState).toHaveBeenCalledTimes(1);
  });

  // A core-only campaign has no combat system, so the server refuses every
  // plugin-state call for it — expiry must not send one.
  it("does nothing in a campaign whose system has no combat", async () => {
    const { mutatePluginState, advanceTimerRound } = setup();

    setTimers([roundTimer()], NOW + 10_000);
    const view = render(
      <RoundClockAutoAdvance campaignId="camp-1" systemId={null} />,
    );
    setTimers([roundTimer()], NOW + 31_000);
    view.rerender(
      <RoundClockAutoAdvance campaignId="camp-1" systemId={null} />,
    );

    expect(mutatePluginState).not.toHaveBeenCalled();
    expect(advanceTimerRound).not.toHaveBeenCalled();
    expect(useCombatStateJson).toHaveBeenCalledWith("camp-1", null);
  });

  it("does nothing when no fight is running", async () => {
    const { mutatePluginState } = setup({ stateJson: null });

    crossZero();

    expect(mutatePluginState).not.toHaveBeenCalled();
  });

  /**
   * The other half of the race guard: two Storytellers watching, or one Storyteller
   * on a laptop and a phone. The server declined this client's advance because
   * another already moved the turn, so restarting the clock here would hand
   * that participant a fresh full turn a beat after they started it.
   */
  it("does not restart the clock when the server declined its advance", async () => {
    const { mutatePluginState, advanceTimerRound } = setup({
      resultJson: encounter(2, "combatant-1"),
    });

    crossZero();

    await waitFor(() => expect(mutatePluginState).toHaveBeenCalled());
    // Let the advance's reply and everything chained on it settle. That chain
    // is microtasks only, so one macrotask turn after the reply resolves is
    // past any advanceTimerRound call it could make.
    await mutatePluginState.mock.results[0]?.value;
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(advanceTimerRound).not.toHaveBeenCalled();
  });
});
