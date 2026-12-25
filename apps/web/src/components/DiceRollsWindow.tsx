import { useState } from "react";
import type { FormEvent, UIEvent } from "react";
import { useQuery } from "urql";
import { X } from "lucide-react";
import {
  Button,
  Combobox,
  EmptyState,
  FormError,
  IconButton,
  Input,
} from "@campaignos/ui";
import type { ComboboxOption } from "@campaignos/ui";

import { CharacterOptionsDocument, MeDocument } from "../gql/graphql";
import { useCampaignDiceFeed } from "../hooks/useCampaignDiceFeed";
import { canParticipate } from "../hooks/useCampaignRole";
import { RollSessionPicker } from "./RollSessionPicker";
import { useDiceRoller } from "../hooks/useDiceRoller";
import { useCampaignContext } from "../lib/CampaignContext";
import { DICE_CHIP_LIMIT } from "../lib/diceChips";
import { unlockDiceRollAudio } from "../lib/diceRollSound";
import { formatRollNotation } from "../lib/diceRollFormat";
import { formatTimeOfDay } from "../lib/timestamps";
import { formatGraphQLError } from "../lib/graphqlError";
import { parseRollCommand } from "../lib/rollCommand";
import {
  canRollAnyCharacter as roleCanRollAnyCharacter,
  defaultRollEntityId,
  filterRollableCharacters,
} from "../lib/rollComposerDefaults";
import { useWindowChromeSync } from "../lib/WindowChromeContext";
import { DiceChips } from "./DiceChips";
import { RollLabel } from "./RollLabel";
import styles from "./DiceRollsWindow.module.css";

// Re-exported for existing importers (MobileDiceDrawer's row type); the
// definition moved to useCampaignDiceFeed with the feed itself.
export type { DiceRollRow } from "../hooks/useCampaignDiceFeed";

// Rolls fetched per page of history, and how close to the bottom of the
// scroll area (in px) the user has to get before the next page loads.
const PAGE_SIZE = 30;
const LOAD_MORE_THRESHOLD_PX = 150;

/**
 * Whether this listener has dismissed the "no character is linked to you"
 * notice, per campaign.
 *
 * Per campaign rather than globally because it is a statement about one
 * table's setup: being a character-less observer in one campaign says nothing
 * about the next. localStorage rather than WorkspaceState for the reason the
 * soundboard's levels are — it is a property of this browser's reader, not
 * campaign state anyone else should see, and it is not worth a mutation.
 *
 * Keyed the same way as ChatWindow's in-character register (one object keyed
 * by campaign id under one key), so the two read alike.
 */
const CHARACTER_NOTICE_KEY = "campaignos:diceRolls.characterNoticeDismissed";

function readNoticeDismissed(campaignId: string): boolean {
  try {
    const raw = window.localStorage.getItem(CHARACTER_NOTICE_KEY);
    const parsed = raw ? (JSON.parse(raw) as Record<string, unknown>) : null;

    return parsed?.[campaignId] === true;
  } catch {
    // A malformed or unavailable store (private mode, quota) must not stop
    // anyone rolling. Showing the notice again is the harmless failure.
    return false;
  }
}

function writeNoticeDismissed(campaignId: string, dismissed: boolean): void {
  try {
    const raw = window.localStorage.getItem(CHARACTER_NOTICE_KEY);
    const parsed = raw ? (JSON.parse(raw) as Record<string, boolean>) : {};

    window.localStorage.setItem(
      CHARACTER_NOTICE_KEY,
      JSON.stringify({ ...parsed, [campaignId]: dismissed }),
    );
  } catch {
    // Nothing worth interrupting a roll for — the dismissal just won't
    // outlive this window.
  }
}

export function DiceRollsWindow() {
  const { campaignId, role, systemId, isWriter } = useCampaignContext();

  // `fetching` is read from both, and that is load-bearing rather than tidy.
  // The "no character is linked to you" notice below keys off an empty
  // character list, and an in-flight query is indistinguishable from an empty
  // one on the values alone — so a player who does own a character was shown
  // the notice on every first paint, and kept it for as long as the queries
  // took. Same for `currentUserId`: filterRollableCharacters matches on
  // ownerUserId === currentUserId, so until `me` resolves every character
  // fails the test and the list is empty for everyone.
  const [{ data: meData, fetching: meFetching }] = useQuery({
    query: MeDocument,
  });
  const [{ data: characterData, fetching: charactersFetching }] = useQuery({
    query: CharacterOptionsDocument,
    variables: { campaignId },
  });

  const currentUserId = meData?.me?.id;
  const canRollAnyCharacter = roleCanRollAnyCharacter(role);

  const characters = filterRollableCharacters(
    characterData?.entities ?? [],
    role,
    currentUserId,
  );
  // Searchable (KAN-157's Combobox): a Storyteller/Owner's list here is
  // every PC in the campaign, not just their own — unbounded the way a
  // player's own handful of characters never is.
  const characterOptions: ComboboxOption[] = [
    { id: "", label: "No character" },
    ...characters.map((character) => ({
      id: character.id,
      label: character.name,
    })),
  ];

  const defaultEntityId = defaultRollEntityId(characters, role);

  // Session resolution, the audio unlock and the mutation itself all live in
  // useDiceRoller — this window contributes only what it alone knows: the
  // parsed command and which character the composer is pointed at.
  const {
    roll,
    isRolling,
    error: rollDiceError,
    activeSession,
    sessionsFetching,
    liveSessions,
    needsSessionChoice,
    chosenSessionId,
    chooseSession,
  } = useDiceRoller(campaignId, { isWriter });

  // Aggregated, newest-first feed across every session (and session-less
  // rolls) in the campaign, paginated backward through history as the user
  // scrolls — see handleScroll below.
  const {
    rolls,
    fetching: pageFetching,
    error: pageError,
    hasMore,
    loadMore,
    refetch,
  } = useCampaignDiceFeed({ campaignId, pageSize: PAGE_SIZE });

  // null means "no explicit choice yet" — falls back to defaultEntityId
  // below. An explicit "" (the composer's "No character" option) is a real,
  // sticky choice once made.
  const [selectedEntityId, setSelectedEntityId] = useState<string | null>(null);
  const entityId = selectedEntityId ?? defaultEntityId;
  const [commandText, setCommandText] = useState("");
  const [commandError, setCommandError] = useState<string | null>(null);
  const [expandedRollIds, setExpandedRollIds] = useState<Set<string>>(
    new Set(),
  );
  const [noticeDismissed, setNoticeDismissed] = useState(() =>
    readNoticeDismissed(campaignId),
  );

  function dismissCharacterNotice() {
    setNoticeDismissed(true);
    writeNoticeDismissed(campaignId, true);
  }

  function toggleExpanded(rollId: string) {
    setExpandedRollIds((current) => {
      const next = new Set(current);
      if (next.has(rollId)) {
        next.delete(rollId);
      } else {
        next.add(rollId);
      }
      return next;
    });
  }

  function handleScroll(event: UIEvent<HTMLDivElement>) {
    const el = event.currentTarget;
    if (
      el.scrollTop + el.clientHeight >=
        el.scrollHeight - LOAD_MORE_THRESHOLD_PX &&
      // The error row carries the retry; one per scroll event would be a storm.
      !pageError
    ) {
      loadMore();
    }
  }

  // sessionsFetching matters here too: while the session list is still
  // loading, `activeSession` can't be determined yet — folding it into the
  // chrome's loading state avoids a flash of "no active session" before the
  // real answer is known.
  useWindowChromeSync(sessionsFetching || pageFetching, refetch);

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    // useDiceRoller unlocks the roll sound for every roll that actually
    // happens; this extra call covers the one case it can't see — a click
    // that fails the parse guard below and never reaches it. Unconditional
    // and synchronous inside the handler on purpose, so a click always
    // counts as the unlock gesture, not just a successful roll. Repeating
    // the unlock is harmless (see unlockDiceRollAudio).
    unlockDiceRollAudio();

    const parsed = parseRollCommand(commandText);
    if (!parsed.ok) {
      setCommandError(parsed.error);
      return;
    }
    if (needsSessionChoice) {
      setCommandError("Choose which live session this roll goes to.");
      return;
    }
    setCommandError(null);
    const submitted = commandText;

    try {
      await roll({
        groups: parsed.value.groups.map((group) => ({
          sides: group.sides,
          count: group.count,
          sign: group.sign,
        })),
        modifier: parsed.value.modifier || undefined,
        label: parsed.value.label ?? undefined,
        entityId,
      });
      // Only the command that was rolled: the next one may be half typed.
      setCommandText((current) => (current === submitted ? "" : current));
    } catch {
      // The failure itself is already in `rollError` below, via the hook's
      // own mutation state — this catch only stops the rejection escaping an
      // event handler as an unhandled promise.
    }
  }

  // Every clause is a reason NOT to claim the player has no character.
  // The two `fetching` guards are the bug fix: an unresolved query looks
  // exactly like an empty result, so without them this notice appeared on
  // first paint for everyone — including the players who do own a character,
  // and including writers, to whom it does not even apply.
  const showCharacterNotice =
    !noticeDismissed &&
    !meFetching &&
    !charactersFetching &&
    role !== undefined &&
    currentUserId !== undefined &&
    !canRollAnyCharacter &&
    characters.length === 0;

  // An Observer reads the table's rolls but may not make one (no
  // CREATE_DICE_ROLL — rollDice answers FORBIDDEN), so the composer, and the
  // hints that are only about rolling, are not offered. Same rule as
  // ChatWindow's composer.
  const canRoll = canParticipate(role);
  const rollError = commandError ?? rollDiceError;
  const targetLabel = needsSessionChoice
    ? "Several sessions are live — choose which one your rolls go to."
    : activeSession
      ? `Rolling into Session #${activeSession.sessionNumber} (live)`
      : "No active session — this roll won't be attached to a session.";
  // Only a writer is asked: they run every live scene, so nothing on the
  // client can tell which one a roll belongs to (see resolveRollSession).
  const showSessionPicker = isWriter && liveSessions.length > 1;
  return (
    <div className={styles.wrap}>
      {rollError ? (
        <FormError>{rollError}</FormError>
      ) : canRoll ? (
        <p className={styles.hint}>{targetLabel}</p>
      ) : null}

      {canRoll && showCharacterNotice ? (
        <p className={styles.hint}>
          <span>
            No character is linked to your account yet — your rolls won't show a
            character name until your Storyteller sets you as its owner (Entity
            window → Settings → Player Character).
          </span>
          <IconButton
            icon={X}
            label="Dismiss this notice"
            variant="ghost"
            size={13}
            className={styles.hintDismiss}
            onClick={dismissCharacterNotice}
          />
        </p>
      ) : null}

      {canRoll && showSessionPicker ? (
        <RollSessionPicker
          id="dice-roll-session"
          liveSessions={liveSessions}
          chosenSessionId={chosenSessionId}
          onChoose={(sessionId) => {
            chooseSession(sessionId);
            setCommandError(null);
          }}
        />
      ) : null}

      {canRoll ? (
        <form className={styles.composer} onSubmit={handleSubmit}>
          {characters.length > 0 ? (
            <Combobox
              id="dice-roll-character"
              aria-label="Character"
              className={styles.characterField}
              value={entityId}
              onChange={setSelectedEntityId}
              options={characterOptions}
            />
          ) : null}

          <Input
            type="text"
            aria-label="Roll command"
            className={styles.commandField}
            placeholder="3d10+1-2d6 Perception check"
            value={commandText}
            onChange={(event) => {
              setCommandText(event.target.value);
              setCommandError(null);
            }}
          />

          <Button type="submit" disabled={isRolling}>
            Roll
          </Button>
        </form>
      ) : null}

      <div className={styles.scrollArea} onScroll={handleScroll}>
        <ul className={styles.feed}>
          {rolls.map((roll) => {
            const isExpanded = expandedRollIds.has(roll.id);
            return (
              <li key={roll.id} className={styles.roll}>
                <div className={styles.rollHeader}>
                  <span className={styles.who}>
                    <span className={styles.roller}>
                      {roll.roller?.user.displayName ?? "Unknown"}
                    </span>
                    {roll.entity ? (
                      <span className={styles.character}>
                        as {roll.entity.name}
                      </span>
                    ) : null}
                    <span className={styles.sessionTag}>
                      {roll.session
                        ? `Session #${roll.session.sessionNumber}`
                        : "No session"}
                    </span>
                  </span>
                  <span className={styles.notation}>
                    {formatRollNotation(roll.groups, roll.modifier)}
                  </span>
                  <span className={styles.total}>{roll.total}</span>
                  <span className={styles.timestamp}>
                    {formatTimeOfDay(roll.createdAt)}
                  </span>
                </div>
                <RollLabel
                  roll={{
                    label: roll.label ?? null,
                    kind: roll.kind,
                    metadataJson: roll.metadataJson,
                    groups: roll.groups,
                    modifier: roll.modifier,
                    total: roll.total,
                  }}
                  systemId={systemId}
                  className={styles.label}
                />
                <DiceChips
                  groups={roll.groups}
                  limit={isExpanded ? Infinity : DICE_CHIP_LIMIT}
                  expanded={isExpanded}
                  onToggleExpanded={() => toggleExpanded(roll.id)}
                />
              </li>
            );
          })}
          {rolls.length === 0 && !hasMore && !pageError ? (
            <li>
              <EmptyState>
                {sessionsFetching || pageFetching
                  ? "Loading…"
                  : "No rolls yet."}
              </EmptyState>
            </li>
          ) : null}
          {/* Scrolling near the bottom loads the next page, but a list that
                doesn't fill the window never scrolls — a short page, or a tall
                maximized window — so the button is the path that always works.
                Shown with an empty list too: a page can come back empty while
                older rolls still exist (a long run this viewer can't see). */}
          {pageError && !pageFetching ? (
            <li className={styles.loadOlder}>
              <p role="alert">
                {formatGraphQLError(pageError) ?? "Unable to load rolls."}
              </p>
              <Button variant="text" onClick={loadMore}>
                Try again
              </Button>
            </li>
          ) : hasMore ? (
            <li className={styles.loadOlder}>
              {pageFetching ? (
                <EmptyState>
                  {rolls.length === 0 ? "Loading…" : "Loading more…"}
                </EmptyState>
              ) : (
                <Button variant="text" onClick={loadMore}>
                  Load older rolls
                </Button>
              )}
            </li>
          ) : null}
        </ul>
      </div>
    </div>
  );
}
