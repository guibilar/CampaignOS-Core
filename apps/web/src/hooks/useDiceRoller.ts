import { useCallback } from "react";
import { useMutation, useQuery } from "urql";
import type { RollDiceInput, RollDiceResult } from "@campaignos/plugin-sdk/ui";

import { RollDiceDocument, SessionsDocument } from "../gql/graphql";
import { normalizeDiceRollGroups } from "../lib/diceRollGroups";
import { unlockDiceRollAudio } from "../lib/diceRollSound";
import { formatGraphQLError } from "../lib/graphqlError";
import { resolveRollSession } from "../lib/rollComposerDefaults";
import { useRollSessionChoice } from "../lib/rollSessionChoice";
import { useLiveRefresh } from "../lib/LiveUpdatesContext";

// Module-level so useLiveRefresh's effect sees one stable array.
const SESSION_RESOURCES = ["SESSION"] as const;

export interface RollIntent extends Omit<RollDiceInput, "kind"> {
  // The character this roll is made for, if any. Everything else about
  // *where* a roll lands — which campaign, which session — is the hook's
  // job, not the caller's.
  entityId?: string | null;
  // ALREADY QUALIFIED as "<pluginId>:<kind>", unlike the unqualified kind a
  // plugin declares on RollDiceInput. The bridge that receives a plugin's
  // roll knows which plugin's surface it came from and qualifies it there
  // (see pluginUI's qualifyRollKind); by the time it reaches this hook the
  // owning plugin is no longer in scope to work it out.
  kind?: string | null;
}

// The single place an intent to roll becomes a persisted roll.
//
// There used to be four of these, hand-written at each call site
// (DiceRollsWindow's composer, MobileDiceDrawer's quick-roll strip,
// CharacterSheetSection's plugin bridge, CombatWindow's per-combatant
// bridge), and they had drifted: only two attached `sessionId`, so every
// skill check, attack and damage roll made from a sheet or
// mid-combat was filed as session-less; only three unlocked the roll sound,
// so a session whose first roll came from the Combat window stayed silent;
// and two of them threw an error string the other two didn't. Those are not
// four decisions a call site should be making — they are properties of
// rolling dice in this app, so they live here.
export function useDiceRoller(
  campaignId: string,
  // Defers the session lookup for a surface that is mounted long before it
  // can be rolled from — MobileDiceDrawer sits in the shell from first paint
  // but stays closed, and shouldn't pay for a query until someone opens it.
  // Safe because opening is the only way to reach `roll`, and opening is
  // what flips this false.
  //
  // `isWriter` decides what happens when several sessions are live at once:
  // a writer chooses (see resolveRollSession), anyone else follows the scene
  // they can see.
  options?: { pause?: boolean; isWriter?: boolean },
) {
  const [rollState, rollDice] = useMutation(RollDiceDocument);
  const paused = options?.pause ?? false;
  const [
    { data: sessionsData, fetching: sessionsFetching },
    reexecuteSessions,
  ] = useQuery({
    query: SessionsDocument,
    variables: { campaignId },
    pause: paused,
  });

  // Which session is live changes mid-game — the Storyteller starts, pauses
  // or finalizes one — and only the Sessions window used to re-read on that.
  // Everywhere else this query stayed cache-first, so a player's rolls kept
  // landing session-less after a start, or carried a paused session's id and
  // were refused outright until a reload.
  const refetchSessions = useCallback(() => {
    if (!paused) {
      reexecuteSessions({ requestPolicy: "network-only" });
    }
  }, [paused, reexecuteSessions]);
  useLiveRefresh(SESSION_RESOURCES, refetchSessions);

  // A roll follows whichever session is IN_PROGRESS right now, or lands
  // session-less when none is. Only a writer with several live sessions picks
  // one by hand. urql dedupes this against the same document the composers
  // already query, so holding it here costs no extra round-trip.
  const [chosenSessionId, chooseSession] = useRollSessionChoice(campaignId);
  const {
    session: activeSession,
    liveSessions,
    needsChoice: needsSessionChoice,
  } = resolveRollSession(sessionsData?.sessions, {
    isWriter: options?.isWriter ?? false,
    chosenId: chosenSessionId,
  });
  const activeSessionId = activeSession?.id;

  const roll = useCallback(
    async (intent: RollIntent): Promise<RollDiceResult> => {
      // MUST be the first statement, before any await: browsers only honour
      // an audio unlock that runs inside the triggering gesture's own
      // synchronous call stack (see lib/diceRollSound.ts). Every caller
      // invokes roll() directly from its click/tap handler, so this line
      // runs in that stack — anything that defers roll() (setTimeout,
      // queueMicrotask, startTransition) silently breaks the unlock.
      unlockDiceRollAudio();

      // Several scenes are live and nothing says which this roll belongs
      // to. Guessing could file a private side scene's roll where the whole
      // table reads it, so refuse until the writer chooses.
      if (needsSessionChoice) {
        // Not "in the Dice Rolls window": an Owner can turn that window off,
        // and the message then pointed at something the Storyteller couldn't
        // open. Every surface that rolls offers the picker itself.
        throw new Error(
          "Several sessions are live — choose which one your rolls go to.",
        );
      }

      const result = await rollDice({
        input: {
          campaignId,
          sessionId: activeSessionId,
          entityId: intent.entityId || undefined,
          label: intent.label ?? undefined,
          kind: intent.kind ?? undefined,
          metadataJson: intent.metadata
            ? JSON.stringify(intent.metadata)
            : undefined,
          groups: intent.groups,
          modifier: intent.modifier || undefined,
        },
      });

      if (!result.data?.rollDice) {
        throw new Error(
          formatGraphQLError(result.error) ?? "Couldn't roll dice.",
        );
      }

      return {
        groups: normalizeDiceRollGroups(result.data.rollDice.groups),
        total: result.data.rollDice.total,
        // A plugin can point its own state handler at the roll it just made
        // (a player's reaction is verified against it server-side).
        id: result.data.rollDice.id,
      };
    },
    [campaignId, activeSessionId, needsSessionChoice, rollDice],
  );

  return {
    roll,
    isRolling: rollState.fetching,
    // For surfaces that render a failed roll rather than catching it. The
    // plugin-facing callers use the thrown error from `roll` instead, since
    // they need it inline next to the control that was clicked.
    error: formatGraphQLError(rollState.error),
    // Exposed for the composers' "Rolling into Session #N" hint — the same
    // session the roll itself will land in, rather than a second lookup that
    // could disagree with it.
    activeSession,
    sessionsFetching,
    // Several live sessions and a writer: the composer offers these and
    // records the choice with chooseSession.
    liveSessions,
    needsSessionChoice,
    chosenSessionId: activeSession?.id ?? null,
    chooseSession,
  };
}
