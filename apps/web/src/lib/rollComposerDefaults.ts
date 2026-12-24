import type { CampaignRole } from "../gql/graphql";

import { isWritingRole } from "../hooks/useCampaignRole";

export interface RollableCharacter {
  id: string;
  ownerUserId?: string | null;
}

export interface RollTargetSession {
  id: string;
  sessionNumber: number;
  status: string;
  /** PUBLIC or PRIVATE; absent is read as PUBLIC. */
  visibility?: string | null;
}

// Shared by DiceRollsWindow's composer and MobileDiceDrawer's quick-roll
// strip, so the two roll surfaces can't drift on who may roll for whom or
// which session a roll lands in.

export function canRollAnyCharacter(role: CampaignRole | undefined): boolean {
  // "May roll for any character" is exactly the writer tier — delegated so
  // the rule can't drift from the one derivation (see roleDerivation.test.ts).
  return isWritingRole(role);
}

// A Storyteller/Owner's list is every PC in the campaign, not just their
// own — a player only ever rolls for characters they actually own.
export function filterRollableCharacters<T extends RollableCharacter>(
  characters: T[],
  role: CampaignRole | undefined,
  currentUserId: string | undefined,
): T[] {
  const rollAny = canRollAnyCharacter(role);
  return characters.filter(
    (character) => rollAny || character.ownerUserId === currentUserId,
  );
}

// A player rolling is rolling *for their character* by default — a
// Storyteller/Owner has no single "their" character among the whole
// campaign's roster, so their composer still defaults to no character
// (a raw/NPC roll) rather than guessing one.
export function defaultRollEntityId(
  characters: RollableCharacter[],
  role: CampaignRole | undefined,
): string {
  return canRollAnyCharacter(role) ? "" : (characters[0]?.id ?? "");
}

// The session a roll targets follows whichever session is actually
// IN_PROGRESS right now, same as a real table: if the Storyteller hasn't
// started (or has paused/finalized) every session, there's no "current" one
// and the roll goes to the session-less log instead.
//
// Nothing stops several sessions being IN_PROGRESS at once — a Storyteller
// running a PRIVATE side scene while the main table plays on — and there the
// wrong guess is a leak, not a cosmetic slip: a side-scene roll filed into the
// PUBLIC session reaches the whole table. So:
//   - one live session: that one;
//   - a non-writer with several: a PRIVATE one (the API only lists a PRIVATE
//     session to its attendees, so any they can see is one they are in — the
//     scene they are rolling in), else the PUBLIC one;
//   - a writer with several: no default. The Storyteller runs both scenes, so
//     nothing on the client can tell which one a roll belongs to; they choose
//     (`chosenId`), and until they do the roll is refused rather than guessed.
// Among equals, the most recently numbered wins.
export interface RollSessionResolution<T> {
  session: T | undefined;
  liveSessions: T[];
  // A writer with several live sessions and no (still-live) choice.
  needsChoice: boolean;
}

export function resolveRollSession<T extends RollTargetSession>(
  sessions: T[] | undefined,
  options: { isWriter?: boolean; chosenId?: string | null } = {},
): RollSessionResolution<T> {
  const live = (sessions ?? [])
    .filter((session) => session.status === "IN_PROGRESS")
    .sort((a, b) => b.sessionNumber - a.sessionNumber);

  if (live.length <= 1) {
    return { session: live[0], liveSessions: live, needsChoice: false };
  }

  if (options.isWriter) {
    const chosen = live.find((session) => session.id === options.chosenId);
    return {
      session: chosen,
      liveSessions: live,
      needsChoice: chosen === undefined,
    };
  }

  const isPrivate = (session: T) => session.visibility === "PRIVATE";
  return {
    session: live.find(isPrivate) ?? live[0],
    liveSessions: live,
    needsChoice: false,
  };
}
