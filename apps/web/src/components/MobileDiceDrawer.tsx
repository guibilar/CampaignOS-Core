import { useState } from "react";
import type { HTMLAttributes, RefObject } from "react";
import { ArrowUpRight } from "lucide-react";
import {
  Button,
  Combobox,
  EmptyState,
  FormError,
  IconButton,
} from "@campaignos/ui";
import type { ComboboxOption } from "@campaignos/ui";
import { useQuery } from "urql";

import { CharacterOptionsDocument, MeDocument } from "../gql/graphql";
import type { CampaignRole } from "../gql/graphql";
import { useCampaignDiceFeed } from "../hooks/useCampaignDiceFeed";
import { canParticipate, isWritingRole } from "../hooks/useCampaignRole";
import { RollSessionPicker } from "./RollSessionPicker";
import { useDiceRoller } from "../hooks/useDiceRoller";
import { formatRollNotation } from "../lib/diceRollFormat";
import { formatGraphQLError } from "../lib/graphqlError";
import { formatTimeOfDay } from "../lib/timestamps";
import { describeRoll } from "../lib/pluginUI";
import {
  defaultRollEntityId,
  filterRollableCharacters,
} from "../lib/rollComposerDefaults";
import { DiceChips } from "./DiceChips";
import { MobileTopSheet } from "./MobileTopSheet";
import { RollLabel } from "./RollLabel";
import styles from "./MobileDiceDrawer.module.css";

export interface MobileDiceDrawerProps {
  campaignId: string;
  // The campaign's declared system — narrows describeRoll so a
  // mismatched-system entity's roll falls back to plain text instead of a
  // foreign plugin's decoded label. An explicit prop (forwarded from
  // MobileDesktop) rather than useCampaignContext, since this is
  // unit-tested standalone without a CampaignContext.Provider.
  systemId?: string | null;
  // Referenced by the status bar's aria-controls.
  id?: string;
  open: boolean;
  onClose: () => void;
  role?: CampaignRole;
  // Foregrounds the full Dice Rolls app (modifiers, labels, history) and
  // closes the shade — the quick-roll strip deliberately stays minimal.
  onOpenApp?: () => void;
  // Wired to MobileDesktop's useTopSheetDrag so the shade follows the
  // finger: the panel node for measuring/moving, and the drag-to-close
  // surface props for the sheet's header and grab handle.
  panelRef?: RefObject<HTMLDivElement | null>;
  handleProps?: HTMLAttributes<HTMLDivElement>;
}

const ROLLS_SHOWN = 30;

// The everyday polyhedral set plus the percentile die — one tap each. A
// count/modifier picker is deliberately not here; anything fancier than
// "roll a d20" is one tap away in the full app.
const QUICK_DICE = [4, 6, 8, 10, 12, 20, 100];

// Tighter than the window's 24: shade rows are narrow and the feed is a
// glance, not a ledger. No expansion state either — the "+N more" is a
// plain marker, and the full app has the expandable version.
const MOBILE_CHIP_LIMIT = 10;

// Android's pulled-down notification shade, holding the campaign's dice log
// with a quick-settings-style roll strip on top: tapping (or dragging)
// MobileStatusBar — wired up by MobileDesktop — drops it into view, and the
// common dice are one tap away without leaving whatever app is open.
export function MobileDiceDrawer({
  campaignId,
  systemId,
  id,
  open,
  onClose,
  role,
  onOpenApp,
  panelRef,
  handleProps,
}: MobileDiceDrawerProps) {
  // Stays true forever once the drawer has been opened at least once, so
  // the queries/subscription don't fire (and stay subscribed) for every
  // mobile session that never touches this — but also don't get re-paused
  // (dropping the live feed) every time the drawer closes again.
  const [hasOpenedOnce, setHasOpenedOnce] = useState(open);
  if (open && !hasOpenedOnce) {
    setHasOpenedOnce(true);
  }

  // One merge algorithm with DiceRollsWindow — the drawer used to keep its
  // own prepend-without-sort copy of this join, which could disagree with
  // the window on ordering around a refetch.
  const {
    rolls: feedRolls,
    fetching,
    error,
    loadMore,
  } = useCampaignDiceFeed({
    campaignId,
    pageSize: ROLLS_SHOWN,
    pause: !hasOpenedOnce,
  });

  // Support data for the quick-roll strip, gated exactly like the log
  // queries above. Me and the character list are usually already in urql's
  // cache from elsewhere in the shell, so the marginal cost is small.
  const [{ data: meData }] = useQuery({
    query: MeDocument,
    pause: !hasOpenedOnce,
  });
  const [{ data: characterData }] = useQuery({
    query: CharacterOptionsDocument,
    variables: { campaignId },
    pause: !hasOpenedOnce,
  });
  // Same deferral as the queries above — the drawer is mounted from first
  // paint but can't be rolled from until it's been opened.
  const {
    roll,
    error: rollError,
    isRolling,
    activeSession,
    liveSessions,
    needsSessionChoice,
    chosenSessionId,
    chooseSession,
  } = useDiceRoller(campaignId, {
    pause: !hasOpenedOnce,
    isWriter: isWritingRole(role),
  });
  const currentUserId = meData?.me?.id;
  const characters = filterRollableCharacters(
    characterData?.entities ?? [],
    role,
    currentUserId,
  );
  const characterOptions: ComboboxOption[] = [
    { id: "", label: "No character" },
    ...characters.map((character) => ({
      id: character.id,
      label: character.name,
    })),
  ];
  // null means "no explicit choice yet" — falls back to the same default
  // the full composer uses (players: their PC; storytellers: none).
  const [selectedEntityId, setSelectedEntityId] = useState<string | null>(null);
  const entityId = selectedEntityId ?? defaultRollEntityId(characters, role);

  const rolls = feedRolls.slice(0, ROLLS_SHOWN);

  async function quickRoll(sides: number) {
    try {
      // The roll's own sound comes from the always-mounted
      // DiceRollFeedbackListener; useDiceRoller does the gesture-time unlock
      // that makes it audible.
      await roll({ groups: [{ sides, count: 1, sign: 1 }], entityId });
    } catch {
      // Surfaced through `rollError` below — caught only so the rejection
      // doesn't escape this tap handler unhandled.
    }
  }

  return (
    <MobileTopSheet
      id={id}
      open={open}
      onClose={onClose}
      title="Dice Rolls"
      headerActions={
        onOpenApp ? (
          <IconButton
            label="Open Dice Rolls app"
            icon={ArrowUpRight}
            onClick={onOpenApp}
          />
        ) : null
      }
      panelRef={panelRef}
      handleProps={handleProps}
    >
      {/* An Observer reads the feed but may not roll (no CREATE_DICE_ROLL),
          so the quick-roll row is not offered — same rule as the desktop
          composer. */}
      {canParticipate(role) ? (
        <div className={styles.quickRoll}>
          {characters.length > 0 ? (
            <Combobox
              id="mobile-drawer-roll-character"
              aria-label="Character"
              className={styles.characterField}
              value={entityId}
              onChange={setSelectedEntityId}
              options={characterOptions}
            />
          ) : null}
          <div className={styles.diceRow}>
            {QUICK_DICE.map((sides) => (
              <button
                key={sides}
                type="button"
                className={styles.dieButton}
                disabled={isRolling || needsSessionChoice}
                onClick={() => quickRoll(sides)}
              >
                d{sides}
              </button>
            ))}
          </div>
          {isWritingRole(role) && liveSessions.length > 1 ? (
            // Shared with the desktop composer: a writer with several live
            // sessions chooses which scene their rolls go to (see
            // resolveRollSession).
            <RollSessionPicker
              id="mobile-drawer-roll-session"
              liveSessions={liveSessions}
              chosenSessionId={chosenSessionId}
              onChoose={chooseSession}
            />
          ) : null}
          {needsSessionChoice ? (
            <p className={styles.sessionHint}>
              Several sessions are live — choose one above.
            </p>
          ) : activeSession ? (
            <p className={styles.sessionHint}>
              → Session #{activeSession.sessionNumber} (live)
            </p>
          ) : null}
          {rollError ? <FormError>{rollError}</FormError> : null}
        </div>
      ) : null}

      {error ? (
        <EmptyState
          variant="panel"
          role="alert"
          action={
            <Button variant="text" disabled={fetching} onClick={loadMore}>
              Try again
            </Button>
          }
        >
          {formatGraphQLError(error) ?? "Unable to load rolls."}
        </EmptyState>
      ) : null}
      {!error && fetching && rolls.length === 0 ? (
        <EmptyState>Loading rolls…</EmptyState>
      ) : null}
      {!error && !fetching && rolls.length === 0 ? (
        <EmptyState>No rolls yet.</EmptyState>
      ) : null}

      <ul className={styles.list}>
        {rolls.map((roll) => {
          // Only the tier is read here now: the row's own label is RollLabel's
          // job, which is what puts a plugin's registered dice-log component
          // on a phone. The tier drives the row's left-border tint, which is
          // this surface's own way of showing an outcome at a glance.
          const outcome = describeRoll(roll, systemId)?.description.tier;
          return (
            <li key={roll.id} className={styles.roll} data-outcome={outcome}>
              <div className={styles.rollTop}>
                <span className={styles.who}>
                  {roll.roller?.user.displayName ?? "Unknown"}
                  {roll.entity ? (
                    <span className={styles.as}> as {roll.entity.name}</span>
                  ) : null}
                </span>
                <span className={styles.time}>
                  {formatTimeOfDay(roll.createdAt)}
                </span>
              </div>
              <div className={styles.rollBottom}>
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
                  className={styles.rollTitle}
                  // Unlike the desktop feed, this row has no separate
                  // notation column — so an ad hoc roll with no note is
                  // named by its notation here or not at all.
                  fallback={formatRollNotation(roll.groups, roll.modifier)}
                />
                <span className={styles.total}>{roll.total}</span>
              </div>
              <DiceChips
                groups={roll.groups}
                limit={MOBILE_CHIP_LIMIT}
                density="compact"
              />
            </li>
          );
        })}
      </ul>
    </MobileTopSheet>
  );
}
