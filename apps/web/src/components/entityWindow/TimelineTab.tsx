import { useCallback, useContext, useEffect, useMemo, useRef } from "react";
import { useQuery } from "urql";
import { Badge, EmptyState, Link } from "@campaignos/ui";

import { EventsDocument } from "../../gql/graphql";
import { useOpenEventWindow } from "../../hooks/useOpenEventWindow";
import {
  LiveUpdatesContext,
  useLiveRefresh,
} from "../../lib/LiveUpdatesContext";
import { windowQueryGate } from "../WindowQueryGate";
import { StaleNotice } from "../StaleNotice";
import { useReportTabChrome } from "./tabChromeSync";
import type { ReportTabChrome } from "./tabChromeSync";
import type { EntitySummary } from "./types";
import styles from "../EntityWindow.module.css";

// Every event this entity took part in, in timeline order — the same
// Event.participants link TimelineWindow filters on, read from the entity's
// side. No new query: the campaign's events are already fetched whole
// (EventsDocument selects participants), so this narrows them client-side
// rather than adding a per-entity endpoint. Filtering preserves the server's
// ordering, so nothing here re-sorts.
const TIMELINE_RESOURCES = ["EVENT", "SESSION"] as const;

/**
 * Re-reads on an ENTITY change naming one of `ids` (or naming none — "one
 * changed, not saying which" cannot be ruled out). useLiveRefresh's `id`
 * filter takes one id; this tab cares about a set, and an unscoped ENTITY
 * subscription re-read the whole campaign's events on every HP write in
 * combat. Same catch-up rule as useLiveRefresh: a consumer that fell behind
 * the bounded log re-reads unconditionally.
 */
function useEntityChangesRefresh(
  ids: ReadonlySet<string>,
  refetch: () => void,
): void {
  const live = useContext(LiveUpdatesContext);
  const seq = live?.seq ?? 0;
  const changes = live?.changes;
  const seenRef = useRef(seq);

  useEffect(() => {
    if (seq === seenRef.current) {
      return;
    }
    const from = seenRef.current;
    seenRef.current = seq;
    const fresh = (changes ?? []).filter((change) => change.seq > from);
    if (
      fresh.length < seq - from ||
      fresh.some(
        (change) =>
          change.resource === "ENTITY" && (!change.id || ids.has(change.id)),
      )
    ) {
      refetch();
    }
  }, [seq, changes, ids, refetch]);
}

export function TimelineTab({
  campaignId,
  entity,
  onReportChrome,
}: {
  campaignId: string;
  entity: EntitySummary;
  onReportChrome: ReportTabChrome;
}) {
  const [{ data, fetching, error }, reexecute] = useQuery({
    query: EventsDocument,
    variables: { campaignId },
  });
  const openEventWindow = useOpenEventWindow(campaignId);

  const refetch = useCallback(() => {
    reexecute({ requestPolicy: "network-only" });
  }, [reexecute]);

  // Its own subscription rather than relying on the window's: EntityWindow
  // only re-reads whichever tab is active, and only on EVENT. A session made
  // PRIVATE drops its link from these rows, and an entity hidden from this
  // viewer drops out of the participants they are matched on.
  // ENTITY is narrowed to this entity (its own visibility decides whether it
  // still shows up as a participant) and to the other participants of the
  // events listed here, whose visibility decides what each event's
  // participant list holds for this viewer. Unscoped, every HP write in
  // combat re-read the whole campaign's events for each open entity window
  // on this tab.
  useLiveRefresh(TIMELINE_RESOURCES, refetch);
  const events = useMemo(
    () =>
      (data?.events ?? []).filter((event) =>
        event.participants.some((participant) => participant.id === entity.id),
      ),
    [data, entity.id],
  );
  const watchedIds = useMemo(
    () =>
      new Set([
        entity.id,
        ...events.flatMap((event) =>
          event.participants.map((participant) => participant.id),
        ),
      ]),
    [events, entity.id],
  );
  useEntityChangesRefresh(watchedIds, refetch);

  // Only a first load blocks the window; a background re-read keeps the rows.
  useReportTabChrome(onReportChrome, fetching && !data, refetch);

  const gate = windowQueryGate({
    fetching: fetching && !data,
    error,
    loaded: Boolean(data),
    noun: "events",
  });
  if (gate) {
    return gate;
  }

  const staleNotice = (
    <StaleNotice error={error} noun="events" onRetry={refetch} />
  );

  if (events.length === 0) {
    return (
      <>
        {staleNotice}
        <EmptyState>
          {entity.name} takes part in no recorded events yet.
        </EmptyState>
      </>
    );
  }

  return (
    <>
      {staleNotice}
      <ul className={styles.timelineList}>
        {events.map((event) => (
          <li key={event.id} className={styles.timelineRow}>
            {/* Rendered raw. This used to run through formatTimestamp, which
              is new Date()-based — so every in-fiction label ("Day 14, after
              the festival") parsed as NaN and displayed "unknown". */}
            <span className={styles.timelineDate}>{event.occurredAt}</span>
            {/* Opens the details window for every role, writers included. This
              used to open the *edit form* for writers and render dead text for
              everyone else, which left a Player looking at an event they could
              not read past the title. A writer reaches the form from the
              details window's own Edit button, one click further on. */}
            <Link
              as="button"
              type="button"
              className={styles.timelineTitleButton}
              onClick={() => openEventWindow(event.id, event.title)}
            >
              {event.title}
            </Link>
            {/* Same marker the Timeline window uses: a Player never receives
              these rows at all, so this only ever tells a Storyteller which of
              their own entries the table cannot read. */}
            {event.visibility === "STORYTELLER" ? (
              <Badge
                variant="neutral"
                size="sm"
                title="Hidden from Players and Observers"
              >
                Storyteller only
              </Badge>
            ) : null}
            {event.session ? (
              <span className={styles.timelineSession}>
                Session {event.session.sessionNumber}
              </span>
            ) : null}
            {event.description ? (
              <p className={styles.timelineDescription}>{event.description}</p>
            ) : null}
          </li>
        ))}
      </ul>
    </>
  );
}
