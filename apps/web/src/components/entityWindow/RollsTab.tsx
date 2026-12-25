import { useCallback, useEffect } from "react";
import { useQuery } from "urql";

import { CampaignDiceRollsDocument } from "../../gql/graphql";
import { useCampaignContext } from "../../lib/CampaignContext";
import { useLatestDiceRoll } from "../../hooks/useLatestDiceRoll";
import { useLiveRefresh } from "../../lib/LiveUpdatesContext";
import { formatRollNotation } from "../../lib/diceRollFormat";
import { windowQueryGate } from "../WindowQueryGate";
import { StaleNotice } from "../StaleNotice";
import { formatRelativeTimestamp } from "../../lib/timestamps";
import { useReportTabChrome } from "./tabChromeSync";
import type { ReportTabChrome } from "./tabChromeSync";
import type { EntitySummary } from "./types";
import { RollLabel } from "../RollLabel";
import styles from "../EntityWindow.module.css";
import { EmptyState } from "@campaignos/ui";

// One screenful; the full log lives in the Dice Rolls window, which is where
// someone reading back a whole session should be.
const ROLL_LIMIT = 20;

// Rolls made for this entity. The character sheet has been *writing* these
// (every plugin roll is tagged with its entity) with nowhere to read them
// back short of scrolling the campaign-wide log — the entityId argument on
// campaignDiceRolls exists for exactly this.
const SESSION_RESOURCES = ["SESSION"] as const;
const ENTITY_RESOURCES = ["ENTITY"] as const;

export function RollsTab({
  campaignId,
  entity,
  onReportChrome,
}: {
  campaignId: string;
  entity: EntitySummary;
  onReportChrome: ReportTabChrome;
}) {
  const { systemId } = useCampaignContext();
  const [{ data, fetching, error }, reexecute] = useQuery({
    query: CampaignDiceRollsDocument,
    variables: { campaignId, entityId: entity.id, limit: ROLL_LIMIT },
  });

  const refetch = useCallback(() => {
    reexecute({ requestPolicy: "network-only" });
  }, [reexecute]);

  // Which rolls this viewer may read depends on the session each was made in
  // (a PRIVATE session's rolls reach its attendees only) and on the entity:
  // a session switched to PRIVATE must take its rolls out of this tab, as the
  // campaign dice log already does.
  //
  // ENTITY is narrowed to this entity: the ping fires for every HP write in
  // combat, and an unscoped re-read made every open entity window sitting on
  // this tab flash its loading overlay on each hit.
  useLiveRefresh(SESSION_RESOURCES, refetch);
  useLiveRefresh(ENTITY_RESOURCES, refetch, { id: entity.id });

  // A roll made *for this entity* while this tab is open should appear in it.
  //
  // Rolls are the one thing on this window that does not travel on the
  // campaignDataChanged ping — rollDice is in NOT_BROADCAST precisely because
  // campaignDiceRolled already carries the row — so this tab used to be
  // fetch-once with nothing but its refresh button, while a live stream of the
  // very rows it renders was already open elsewhere on the page.
  //
  // Costs nothing to join: urql keys a result source per operation, so this
  // shares the one stream DiceRollFeedbackListener and the dice log already
  // hold. A re-read rather than merging the pushed row in, because this is a
  // paged query filtered by entity and the merge would have to reproduce that
  // filter and that ordering — the same reason the ping wire re-reads instead
  // of pushing rows.
  const latestRoll = useLatestDiceRoll(campaignId);
  const latestRollId =
    latestRoll?.entity?.id === entity.id ? latestRoll.id : null;

  useEffect(() => {
    if (latestRollId) {
      refetch();
    }
  }, [latestRollId, refetch]);

  // Only a first load blocks the window. A background re-read keeps the rows
  // on screen, and reporting it raised the blocking overlay over a tab the
  // reader was using.
  useReportTabChrome(onReportChrome, fetching && !data, refetch);

  const gate = windowQueryGate({
    fetching: fetching && !data,
    error,
    loaded: Boolean(data),
    noun: "rolls",
  });
  if (gate) {
    return gate;
  }

  const staleNotice = (
    <StaleNotice error={error} noun="rolls" onRetry={refetch} />
  );

  const page = data?.campaignDiceRolls;
  const rolls = page?.rolls ?? [];

  if (rolls.length === 0) {
    return (
      <>
        {staleNotice}
        <EmptyState>No dice have been rolled for this entity.</EmptyState>
      </>
    );
  }

  return (
    <div className={styles.rollsTab}>
      {staleNotice}
      <ul className={styles.rollList}>
        {rolls.map((roll) => (
          <li key={roll.id} className={styles.rollRow}>
            <div className={styles.rollHeader}>
              <span className={styles.rollNotation}>
                {formatRollNotation(roll.groups, roll.modifier)}
              </span>
              <span className={styles.rollTotal}>{roll.total}</span>
              <span className={styles.rollMeta}>
                {roll.roller?.user.displayName ?? "Unknown"} ·{" "}
                {formatRelativeTimestamp(roll.createdAt)}
              </span>
            </div>
            {/* The label goes on its own line beneath the header, the same
                shape DiceRollsWindow uses: a plugin's renderer brings badges
                of its own and would otherwise fight the notation, total and
                roller for the first line's width. */}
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
              className={styles.rollLabel}
            />
          </li>
        ))}
      </ul>
      {page?.hasMore ? (
        <EmptyState>
          Showing the {ROLL_LIMIT} most recent — the Dice Rolls window has the
          rest.
        </EmptyState>
      ) : null}
    </div>
  );
}
