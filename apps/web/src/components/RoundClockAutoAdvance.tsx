import { useEffect, useMemo, useRef } from "react";
import { useMutation } from "urql";
import { findCombatPlugin, KNOWN_PLUGINS } from "@campaignos/plugin-runtime";

import {
  AdvanceCampaignTimerRoundDocument,
  MutatePluginStateDocument,
} from "../gql/graphql";
import { useCampaignRole } from "../hooks/useCampaignRole";
import { useCampaignTimers } from "../hooks/useCampaignTimers";
import { useCombatStateJson } from "../hooks/useCombatStateJson";
import { findRoundTimer, isExpired } from "../lib/campaignTimers";

export interface RoundClockAutoAdvanceProps {
  campaignId: string;
  // The campaign's declared system; null means core-only, which has no
  // combat to advance (see findCombatPlugin).
  systemId: string | null | undefined;
}

/**
 * The turn this listener is watching: the round number and whose turn it is.
 *
 * Only what the compare-and-swap needs, parsed out of the encounter blob
 * locally — the host keeps no combat type of its own, the same call
 * CombatWindow makes about its own view of this state.
 */
interface TurnKey {
  round: number;
  combatantId: string;
}

function readTurn(stateJson: string | null): TurnKey | null {
  if (!stateJson) {
    return null;
  }

  try {
    const state = JSON.parse(stateJson) as {
      round?: unknown;
      currentIndex?: unknown;
      participants?: { combatantId?: unknown }[];
    };
    const combatantId =
      typeof state.currentIndex === "number"
        ? state.participants?.[state.currentIndex]?.combatantId
        : undefined;

    return typeof state.round === "number" && typeof combatantId === "string"
      ? { round: state.round, combatantId }
      : null;
  } catch {
    // Malformed state means no turn to advance, which is the same answer as
    // "no fight running" — and CombatWindow already reports the parse failure
    // to the console for whoever is watching.
    return null;
  }
}

/**
 * Moves the combat turn on when a round clock set to `autoAdvanceTurn` crosses
 * zero (KAN-275).
 *
 * Structured on `TimerCompletionListener`, which is the existing precedent for
 * acting on a derived expiry, and which already solved the two hard parts:
 * `undefined` vs `false` as the last-known state (so a page loaded mid-overrun
 * does not fire for something that happened before the user arrived), and the
 * RUNNING guard on top of `isExpired` (so a paused timer whose duration was
 * edited below its elapsed cannot "expire" without ever ticking).
 *
 * **Exactly one client may act**, and that is the part this feature can most
 * easily get wrong. Every connected client derives the same expiry from the
 * same server clock, so an unguarded effect has all of them race to advance
 * the same encounter — a table of five would jump five participants at zero.
 * Two things prevent it, deliberately belt *and* braces:
 *
 * 1. Only a writer fires at all. Players and Observers watch the clock reach
 *    zero and do nothing, which reduces the usual table to a single actor.
 * 2. The advance itself is a compare-and-swap: it names the turn it believes
 *    it is ending, and the server no-ops if that is no longer the current one
 *    (see CombatEncounterService.advanceTurn). That is what covers the case
 *    the role gate cannot — a table with two Storytellers, or one Storyteller with
 *    the app open on a laptop and a phone.
 *
 * Mounted once per campaign in CampaignDesktopPage, alongside
 * TimerCompletionListener and for the same reason: a shot clock the whole
 * table is watching has to keep working with the Combat window closed or
 * minimized, and DesktopBoard unmounts a minimized window's content.
 *
 * Nothing ticks server-side and that stays true — expiry remains derived,
 * never stored. This is a client acting on it, not a job.
 */
export function RoundClockAutoAdvance({
  campaignId,
  systemId,
}: RoundClockAutoAdvanceProps) {
  const { timers, serverNowMs, anchored } = useCampaignTimers(campaignId);
  const { isWriter } = useCampaignRole(campaignId);
  const { stateJson } = useCombatStateJson(campaignId, systemId);

  const [, mutatePluginState] = useMutation(MutatePluginStateDocument);
  const [, advanceTimerRound] = useMutation(AdvanceCampaignTimerRoundDocument);

  const combat = findCombatPlugin(KNOWN_PLUGINS, systemId);
  const roundTimer = findRoundTimer(timers);
  const turn = useMemo(() => readTurn(stateJson), [stateJson]);

  // Read inside the effect without being a dependency: `turn` changes on every
  // combat action, and re-running the edge detector because somebody attacked
  // would re-evaluate an expiry that has not moved.
  const turnRef = useRef(turn);
  useEffect(() => {
    turnRef.current = turn;
  }, [turn]);

  // Last observed expired-ness. `undefined` (never observed) is deliberately
  // distinct from `false`: a client that loads with the clock already past
  // zero records that silently rather than advancing a turn that ran out
  // before it arrived — the same distinction TimerCompletionListener draws,
  // and it matters more here, because this one has a side effect on the table.
  const lastExpiredRef = useRef<boolean | undefined>(undefined);

  useEffect(() => {
    if (!roundTimer?.autoAdvanceTurn) {
      // Nothing armed. Clearing the memory re-arms the edge cleanly for
      // whenever the setting is turned back on.
      lastExpiredRef.current = undefined;
      return;
    }

    // Nothing is observed until the clock is corrected against the server:
    // an uncorrected first reading on a slow device recorded `false` for a
    // clock already past zero, and the corrected one a render later read as
    // a fresh crossing — advancing a turn that ran out before we arrived.
    if (!anchored) {
      return;
    }

    // Only a moving clock can newly run out — see TimerCompletionListener's
    // note on why `isExpired` alone is not enough. The expiry itself is
    // recorded while paused too: resuming a clock that already ran out must
    // not end a second turn.
    const expired = isExpired(roundTimer, serverNowMs);
    const crossedZero =
      roundTimer.state === "RUNNING" &&
      lastExpiredRef.current === false &&
      expired;

    lastExpiredRef.current = expired;

    if (!crossedZero || !isWriter || !combat) {
      return;
    }

    const current = turnRef.current;

    // No fight running, so there is no turn for the clock to move on. The
    // timer still rings (TimerCompletionListener is independent of this) —
    // it simply has nothing to advance.
    if (!current) {
      return;
    }

    void (async () => {
      const result = await mutatePluginState({
        campaignId,
        pluginId: combat.pluginId,
        key: combat.combat.stateKey,
        method: "advanceTurn",
        argsJson: JSON.stringify({
          expectedRound: current.round,
          expectedCombatantId: current.combatantId,
        }),
      });

      const json = result.data?.mutatePluginState?.state;

      if (!json) {
        return;
      }

      const advanced = readTurn(json);

      // The compare-and-swap declined: another client got there first, and its
      // own restart of the clock is already on its way. Restarting it here too
      // would hand that participant a fresh full turn a beat after they
      // started it.
      if (
        !advanced ||
        (advanced.round === current.round &&
          advanced.combatantId === current.combatantId)
      ) {
        return;
      }

      // Mirrors what CombatWindow's Next Turn does, and for the same reason:
      // the shot clock restarts every TURN while the round number follows the
      // encounter's, so the two can never drift apart.
      //
      // Conditional on the run this client saw expire. The check above cannot
      // catch a lost race on its own: when the encounter's compare-and-swap
      // declines, the handler hands back the encounter as the winner left it,
      // which is exactly the "turn after current" this client would have
      // produced itself. The timer's own `startedAt` is what tells the two
      // apart — the winner's restart moved it, so the loser's advance is a
      // no-op instead of handing the next combatant a fresh turn a beat late.
      await advanceTimerRound({
        id: roundTimer.id,
        round: advanced.round,
        expectedStartedAt: roundTimer.startedAt ?? null,
      });
    })();
  }, [
    roundTimer,
    serverNowMs,
    anchored,
    isWriter,
    combat,
    campaignId,
    mutatePluginState,
    advanceTimerRound,
  ]);

  return null;
}
