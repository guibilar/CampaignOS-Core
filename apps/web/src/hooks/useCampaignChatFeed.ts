import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { CombinedError } from "urql";
import { useClient, useMutation, useQuery, useSubscription } from "urql";

import { useLiveRefresh } from "../lib/LiveUpdatesContext";

import {
  useConnectionStatus,
  useReconnectRefetch,
} from "./useConnectionStatus";

import {
  CampaignChatMessagesDocument,
  CampaignChatMessagesSinceDocument,
  CampaignChatRevisionsSinceDocument,
  MarkChatReadDocument,
  OnCampaignChatMessageChangedDocument,
  OnCampaignChatMessageDocument,
  UnreadChatCountDocument,
} from "../gql/graphql";
import type {
  CampaignChatMessagesQuery,
  OnCampaignChatMessageChangedSubscription,
  OnCampaignChatMessageSubscription,
} from "../gql/graphql";

const NO_RESOURCES: readonly never[] = [];
export type ChatMessageRow =
  CampaignChatMessagesQuery["campaignChatMessages"]["messages"][number];

function sliceFrom<T>(rows: T[], floor: number): T[] {
  return floor > rows.length ? rows : rows.slice(floor);
}

function accumulateMessages(
  messages: ChatMessageRow[] = [],
  response: OnCampaignChatMessageSubscription,
): ChatMessageRow[] {
  // Null is the server dropping this event for this subscriber (see the
  // campaignChatMessage resolver) — not an error, and not something to
  // accumulate.
  if (!response.campaignChatMessage) {
    return messages;
  }
  return [...messages, response.campaignChatMessage];
}

/**
 * Edits and retractions, accumulated newest-last.
 *
 * Kept as a list rather than collapsed into a map here so it composes with the
 * other three sources in one merge below. Two revisions of the same message
 * still resolve correctly: the later one is later in the list, and the merge
 * is a last-write-wins insert keyed by id.
 */
function accumulateRevisions(
  revisions: ChatMessageRow[] = [],
  response: OnCampaignChatMessageChangedSubscription,
): ChatMessageRow[] {
  if (!response.campaignChatMessageChanged) {
    return revisions;
  }
  return [...revisions, response.campaignChatMessageChanged];
}

/**
 * How far along a message's revision history a copy is. Null (never revised)
 * sorts oldest; a retraction always sorts after the edits it followed, because
 * the server refuses to edit a tombstone.
 */
function revisionStamp(message: ChatMessageRow): number {
  const revised = message.deletedAt ?? message.editedAt;
  return revised ? Date.parse(revised) : 0;
}

/**
 * Inserts a copy of a message into the merge, keeping whichever copy is
 * further along its revision history.
 *
 * Order-independent on purpose. Five sources feed this feed — paged history, a
 * reconnect stitch, the live append, live revisions and revision catch-up —
 * and they interleave differently on every reconnect. A plain last-write-wins
 * would let a page fetched before a delete land after the delete event and put
 * the withdrawn text back on screen; comparing the stamp means every ordering
 * converges on the same feed.
 */
function mergeMessage(
  into: Map<string, ChatMessageRow>,
  message: ChatMessageRow,
): void {
  const existing = into.get(message.id);

  if (existing && revisionStamp(existing) > revisionStamp(message)) {
    return;
  }

  into.set(message.id, message);
}

/**
 * The same ceiling the server's count stops at (MAX_UNREAD_COUNT in
 * ChatMessageService). Applied to the server count *plus* what arrived live,
 * so the badge never reads "104+" off a capped 99 and five new messages.
 */
const MAX_UNREAD_COUNT = 99;

/** How much each live stream had delivered at some moment. */
interface LiveCounts {
  messages: number;
  revisions: number;
}

export interface UseCampaignChatFeedOptions {
  campaignId: string;
  // Messages fetched per page of history (also the page size loadMore appends).
  pageSize: number;
  // Lets a consumer that isn't showing the feed yet skip paying for the query
  // or the subscription, the way MobileDiceDrawer does for dice.
  pause?: boolean;
  /**
   * This member, so their own messages don't count towards the badge.
   *
   * Passed in rather than queried here: the desktop shell that owns this feed
   * already holds the answer, and a second `me` query inside the feed would
   * make every consumer's test provide one to get a chat message counted.
   *
   * Undefined means "not known yet", and then everything counts — the same
   * behaviour as before this existed. A message arriving in the moment before
   * `me` resolves is the only case, and the server's count reconciles it on
   * the next mark-read regardless.
   */
  currentUserId?: string | null;
}

export interface CampaignChatUnread {
  count: number;
  // True when the real number is above the server's cap — render as "99+".
  capped: boolean;
}

export interface CampaignChatFeed {
  // Newest first, deduplicated by id across paged history, the live
  // subscription, and any reconnect catch-up.
  messages: ChatMessageRow[];
  fetching: boolean;
  error: CombinedError | undefined;
  hasMore: boolean;
  // Loads the next older page, or retries the last page when it failed.
  loadMore: () => void;
  refetch: () => void;
  // How many messages this member has not read and may read. Maintained
  // locally as messages arrive and reconciled with the server on mount and
  // after each `markRead`.
  unread: CampaignChatUnread;
  /**
   * Marks everything currently in the feed as read. Called by ChatWindow
   * while it is open — the feed itself never decides that a message has been
   * seen, because it keeps running with the window closed.
   */
  markRead: () => void;
}

/**
 * A campaign's party chat: paged history merged with the live push, plus the
 * one thing the dice feed does not need — a catch-up after the stream drops.
 *
 * Two differences from `useCampaignDiceFeed`, both load-bearing:
 *
 * 1. **Ordering is by `cursor`, not `createdAt`.** The cursor is
 *    `<iso>|<id>`, which sorts lexicographically in exactly the
 *    `(createdAt, id)` order the server pages in — so the client's sort and
 *    the server's ORDER BY cannot disagree, even when two messages share a
 *    millisecond. Sorting on `createdAt` alone (what the dice feed does)
 *    leaves tied messages free to swap places between renders.
 *
 * 2. **Reconnects fetch the gap.** graphql-yoga's pub/sub has no replay: a
 *    stream that drops and resubscribes silently misses everything published
 *    while it was away. For dice that is a cosmetic gap; for chat it is lost
 *    conversation. So whenever the connection is likely to have been
 *    interrupted — the subscription errored and recovered, the tab was
 *    hidden and came back, the browser went offline and returned — this asks
 *    for everything after the newest message it holds. If that answer is
 *    itself truncated (`hasMore`), the gap was bigger than one page and the
 *    feed reloads from the top rather than stitching a partial catch-up onto
 *    stale history.
 */
export function useCampaignChatFeed({
  campaignId,
  pageSize,
  pause = false,
  currentUserId,
}: UseCampaignChatFeedOptions): CampaignChatFeed {
  const client = useClient();

  // `cursor` is the encoded cursor of the oldest message currently loaded,
  // sent as `before` to fetch the next page older than it.
  const [cursor, setCursor] = useState<string | undefined>(undefined);

  /**
   * Set by `refetch` until the reloaded first page arrives from the network.
   *
   * A reload exists because what is held may be wrong — most pointedly after a
   * demotion, when it holds Storyteller-channel lines the viewer may no longer
   * read. Resetting the cursor re-ran the query under cache-and-network, and
   * urql answered first from its cache: the very first page read under the
   * old role, Storyteller rows included, merged straight back in, with the
   * network page only ever adding to it. So while this is set, cached and
   * stale answers are ignored and the first fresh network page *replaces*
   * what is held instead of merging into it.
   */
  const [reloading, setReloading] = useState<LiveCounts | false>(false);

  const [
    {
      data: pageData,
      fetching: pageFetching,
      error: pageError,
      stale: pageStale,
    },
    reexecutePageQuery,
  ] = useQuery({
    query: CampaignChatMessagesDocument,
    variables: { campaignId, before: cursor, limit: pageSize },
    pause,
    // Consumers unmount on close and remount on reopen, so cache-first
    // (urql's default) would keep serving whatever was cached from the last
    // time the window was open. cache-and-network shows that instantly and
    // still fires a fresh fetch, so messages sent while it was closed appear
    // straight away. During a reload its cached answer (marked `stale`) is
    // ignored — see `reloading`.
    requestPolicy: "cache-and-network",
  });

  const [pageMessages, setPageMessages] = useState<ChatMessageRow[]>(
    () => pageData?.campaignChatMessages?.messages ?? [],
  );
  const [hasMore, setHasMore] = useState(
    () => pageData?.campaignChatMessages?.hasMore ?? true,
  );
  /**
   * Where the next older page starts, as the server reported it.
   *
   * Not the oldest message on screen, for two reasons. The server reads past
   * messages it does not return — a long Storyteller-only stretch — and paging
   * from the last message *received* re-read that stretch forever, with an
   * unchanged cursor and so no request at all. And the oldest row on screen
   * need not be a page row: a catch-up or a live message can be older than
   * everything paged in, and paging from it skipped the history in between.
   */
  const [nextCursor, setNextCursor] = useState<string | null | undefined>(
    () => pageData?.campaignChatMessages?.nextCursor,
  );
  // Messages recovered by a catch-up fetch. Kept separate from `pageMessages`
  // so a history refetch (which replaces that list) can't drop them.
  const [recovered, setRecovered] = useState<ChatMessageRow[]>([]);
  // Edits and retractions recovered by a catch-up fetch, kept separate for the
  // same reason.
  const [revised, setRevised] = useState<ChatMessageRow[]>([]);
  /**
   * The server clock this feed is known to be current as of — read off
   * whichever page or revision response landed last, and handed back as
   * `since` on the next revision catch-up.
   *
   * A ref rather than state: nothing renders from it, and making it state
   * would re-run the catch-up callback (and rebind the window listeners that
   * depend on it) on every fetch. Written from an effect rather than during
   * render, like `newestCursorRef` below.
   */
  const syncedAtRef = useRef<string | undefined>(undefined);

  // Adjusting state during render — React's sanctioned alternative to an
  // effect for this — rather than in a useEffect: switching campaigns resets
  // pagination, and each newly arrived page folds into the accumulated list,
  // both before the next paint rather than one render late.
  const [lastCampaignId, setLastCampaignId] = useState(campaignId);
  const [lastPageData, setLastPageData] = useState(pageData);
  const [lastPageError, setLastPageError] = useState(pageError);
  const [liveFloor, setLiveFloor] = useState<LiveCounts>({
    messages: 0,
    revisions: 0,
  });
  if (campaignId !== lastCampaignId) {
    setLastCampaignId(campaignId);
    setPageMessages([]);
    setRecovered([]);
    setRevised([]);
    setCursor(undefined);
    setHasMore(true);
    setNextCursor(undefined);
    setReloading(false);
  } else if (reloading) {
    // Only the reloaded first page, fresh from the network, may land. Anything
    // else — the page held before the reload, a cached or stale copy of it —
    // is what the reload exists to discard.
    if (pageData !== lastPageData) {
      setLastPageData(pageData);
      if (
        pageData?.campaignChatMessages &&
        cursor === undefined &&
        !pageStale &&
        !pageFetching
      ) {
        const page = pageData.campaignChatMessages;
        setPageMessages(page.messages);
        setHasMore(page.hasMore);
        setNextCursor(page.nextCursor);
        // The page speaks for everything that had arrived live when it was
        // asked for. Merged on top of it, an older live message left a gap in
        // the history between itself and the page that nothing filled in.
        setLiveFloor(reloading);
        setReloading(false);
      }
    } else if (pageError && pageError !== lastPageError && !pageFetching) {
      // A failed reload must not leave the feed pinned to network-only with
      // nothing accepted; the error surfaces and the next refetch retries.
      setLastPageError(pageError);
      setReloading(false);
    }
  } else if (pageData !== lastPageData) {
    setLastPageData(pageData);
    if (pageData?.campaignChatMessages) {
      const page = pageData.campaignChatMessages;
      setPageMessages((current) => {
        const merged = new Map(current.map((message) => [message.id, message]));
        for (const message of page.messages) {
          merged.set(message.id, message);
        }
        return [...merged.values()];
      });
      setHasMore(page.hasMore);
      setNextCursor(page.nextCursor);
    }
  }

  // The authoritative count, refetched on mount and after a markRead. Between
  // those it is adjusted locally from arriving messages — a round trip per
  // message would be a query per message for a number that changes by one.
  const [{ data: unreadData }, reexecuteUnreadQuery] = useQuery({
    query: UnreadChatCountDocument,
    variables: { campaignId },
    pause,
    requestPolicy: "cache-and-network",
  });
  const [, markChatRead] = useMutation(MarkChatReadDocument);
  /**
   * The newest position this member has marked read from here. Live arrivals
   * at or before it are not added to the badge, which covers the window
   * between a mark-read landing and the refreshed server count arriving.
   */
  // Keyed by campaign, so switching campaigns cannot carry one campaign's
  // read position into another's badge.
  const [readMark, setReadMark] = useState<
    { campaignId: string; cursor: string } | undefined
  >(undefined);
  const readThrough =
    readMark?.campaignId === campaignId ? readMark.cursor : undefined;

  const [{ data: liveData }] = useSubscription(
    {
      query: OnCampaignChatMessageDocument,
      variables: { campaignId },
      pause,
    },
    accumulateMessages,
  );

  // A second stream, not a second kind of event on the first: an edit replaces
  // a row this client already holds, and merging it as an append would show
  // the message twice. Its error is deliberately not wired into the catch-up
  // below — see the note there.
  const [{ data: revisionData }] = useSubscription(
    {
      query: OnCampaignChatMessageChangedDocument,
      variables: { campaignId },
      pause,
    },
    accumulateRevisions,
  );

  // Live arrivals before `liveFloor` are dropped from the merge: set when
  // this viewer's role changes and the feed reloads from the top. The live
  // streams keep what they delivered under the old role — a demoted
  // Co-Storyteller's screen held every STORYTELLER-channel line received this
  // session, and no later revision would ever reach them — so they are
  // floored and the reloaded page, read under the new role, is what remains.
  // A stream that restarted (another campaign, a pause) starts its
  // accumulation over, so a floor past its end belongs to the old one.
  const liveMessages = useMemo(
    () => sliceFrom(liveData ?? [], liveFloor.messages),
    [liveData, liveFloor.messages],
  );
  const liveRevisions = useMemo(
    () => sliceFrom(revisionData ?? [], liveFloor.revisions),
    [revisionData, liveFloor.revisions],
  );

  const messages = useMemo(() => {
    const merged = new Map<string, ChatMessageRow>();
    for (const message of pageMessages) {
      mergeMessage(merged, message);
    }
    for (const message of recovered) {
      mergeMessage(merged, message);
    }
    for (const message of liveMessages) {
      mergeMessage(merged, message);
    }
    // The two revision sources — live and caught-up — patch only messages the
    // feed already holds. They used to be inserted like any other row, and a
    // revision to a month-old message (an edit, a Storyteller's retraction, or
    // simply the catch-up, which returns every revised message in the campaign)
    // became the oldest row on screen: the page cursor jumped to it, and the
    // history in between was skipped. Kept rather than discarded, so one that
    // arrives before its message is paged in still applies once it is — the
    // merge decides by revision stamp, not arrival order.
    for (const message of [...liveRevisions, ...revised]) {
      if (merged.has(message.id)) {
        mergeMessage(merged, message);
      }
    }
    // Descending by cursor is descending by (createdAt, id) — the exact
    // inverse of the server's page order, ties included. A retracted message
    // keeps its cursor and so keeps its place, which is what stops a deletion
    // from looking like a dropped event.
    return [...merged.values()].sort((a, b) =>
      b.cursor.localeCompare(a.cursor),
    );
  }, [pageMessages, recovered, liveMessages, liveRevisions, revised]);

  /**
   * Messages that arrived live and are not already in the server's count.
   *
   * Derived rather than tallied. A tally reset whenever a fresh count landed
   * raced the count in both directions: a live event landing after a count
   * that already included its message was counted twice, and one landing
   * just before a count that had not included it was wiped by the reset. The
   * count now says how far it got (`countedThrough`), and an arrival is added
   * only if it is newer than that — and newer than what was marked read here.
   *
   * Counted by their current state in the feed, so a message retracted after
   * it arrived stops counting: a post-and-retract left a badge pointing at a
   * "Message deleted" row.
   */
  const countedThrough = unreadData?.unreadChatCount.countedThrough ?? null;
  const liveUnread = useMemo(() => {
    const byId = new Map(messages.map((message) => [message.id, message]));
    const counted = new Set<string>();

    for (const arrival of liveMessages) {
      const message = byId.get(arrival.id) ?? arrival;

      if (
        // Your own message is not news to you. It arrives here like any
        // other, because the server echoes it back down the same stream that
        // carries everyone else's — so the sender has to be filtered out by
        // author, not assumed absent. Same rule the server applies to the
        // authoritative count; see ChatMessageService.countUnread.
        (currentUserId && message.authorUserId === currentUserId) ||
        message.deletedAt !== null ||
        (countedThrough !== null && message.cursor <= countedThrough) ||
        (readThrough !== undefined && message.cursor <= readThrough)
      ) {
        continue;
      }

      counted.add(message.id);
    }

    return counted.size;
  }, [messages, liveMessages, currentUserId, countedThrough, readThrough]);

  // Read when a reload is asked for, which can be after an await in the
  // catch-up below, so a captured count would be out of date.
  const liveCounts = useMemo(
    () => ({
      messages: liveData?.length ?? 0,
      revisions: revisionData?.length ?? 0,
    }),
    [liveData?.length, revisionData?.length],
  );
  const liveCountsRef = useRef(liveCounts);
  useEffect(() => {
    liveCountsRef.current = liveCounts;
  }, [liveCounts]);

  const refetch = useCallback(() => {
    setPageMessages([]);
    setRecovered([]);
    // Dropped with the rest: the fresh page carries each message's current
    // `editedAt`/`deletedAt` already, so replaying old revisions over it would
    // at best be a no-op and at worst re-apply a revision to a message the
    // reload no longer includes.
    setRevised([]);
    setHasMore(true);
    setNextCursor(undefined);
    setLastPageError(pageError);
    setReloading(liveCountsRef.current);
    if (cursor === undefined) {
      reexecutePageQuery({ requestPolicy: "network-only" });
    } else {
      // Clearing the cursor re-runs the query on its own; forcing a
      // re-execute as well would fire the same request twice.
      setCursor(undefined);
    }
  }, [cursor, pageError, reexecutePageQuery]);

  function loadMore() {
    if (pageFetching) {
      return;
    }

    // The page asked for last never arrived, so ask for it again. Setting the
    // same cursor would send nothing; a failed first page is a failed reload.
    if (pageError) {
      if (cursor === undefined) {
        refetch();
      } else {
        reexecutePageQuery({ requestPolicy: "network-only" });
      }
      return;
    }

    if (!hasMore) {
      return;
    }

    // The server's position when it gave one. The oldest *paged* row is the
    // fallback for a server that does not — never the oldest row on screen,
    // which may have come from a catch-up or the live stream.
    const next = nextCursor ?? pageMessages.at(-1)?.cursor;

    if (!next) {
      return;
    }

    setCursor(next);
  }

  // Read inside the catch-up callback without making it a dependency: it
  // changes on every new message, and rebinding the window listeners that
  // often would be pure churn. Kept in sync from an effect rather than
  // written during render — and declared before the two effects that read it
  // so it is already current when they run in the same commit.
  const newestCursor = messages[0]?.cursor;
  const newestCursorRef = useRef<string | undefined>(newestCursor);
  useEffect(() => {
    newestCursorRef.current = newestCursor;
  }, [newestCursor]);

  /**
   * The newest message held at the moment the socket dropped.
   *
   * What a reconnect catch-up asks from. The newest message held *now* is the
   * wrong answer once the socket is back: the first live message after the
   * resubscribe can land in the same render as the reconnect signal, and
   * catching up from it skipped everything said while the socket was down —
   * stitched over silently, since the answer then had no `hasMore` to say so.
   * Cleared once a catch-up has used it.
   */
  const { phase } = useConnectionStatus();
  const dropCursorRef = useRef<string | undefined>(undefined);
  const lastPhaseRef = useRef(phase);
  useEffect(() => {
    const wasConnected = lastPhaseRef.current === "connected";
    lastPhaseRef.current = phase;

    if (
      wasConnected &&
      (phase === "reconnecting" ||
        phase === "offline" ||
        phase === "stopped") &&
      dropCursorRef.current === undefined
    ) {
      dropCursorRef.current = newestCursorRef.current;
    }
  }, [phase]);

  // Whether the newest page has come back at all — what tells "empty" from
  // "not loaded yet" when there is no cursor to catch up from.
  const pageLoaded =
    cursor === undefined &&
    !pageFetching &&
    pageData?.campaignChatMessages !== undefined;
  const pageLoadedRef = useRef(pageLoaded);
  useEffect(() => {
    pageLoadedRef.current = pageLoaded;
  }, [pageLoaded]);

  // Every page read carries the server clock it was correct as of; the newest
  // one is what the next revision catch-up asks from. Switching campaigns
  // replaces `pageData` with the new campaign's, so this needs no reset of its
  // own — and a stale value in the render or two before that only costs a
  // slightly wider revision window, since the query is campaign-scoped anyway.
  //
  // Only the newest page counts. An older page from loadMore is correct as of
  // its own read, but only for the older messages it carries — taking its
  // clock would move the revision cutoff past edits and retractions made to
  // the newest messages while the socket was down, and the catch-up would
  // never ask for them.
  const syncedAt =
    cursor === undefined ? pageData?.campaignChatMessages?.syncedAt : undefined;
  useEffect(() => {
    if (syncedAt) {
      syncedAtRef.current = syncedAt;
    }
  }, [syncedAt]);

  /**
   * The revisions half of a catch-up: what was edited or retracted while this
   * client was away.
   *
   * Separate from the messages half below because the two ask different
   * questions of different indexes, and because this one has to run even when
   * the other has nothing to do — a session where nobody spoke but the
   * Storyteller retracted a whisper produces no new messages at all, and
   * without this the withdrawn text stays on screen.
   */
  const catchUpRevisions = useCallback(async () => {
    const since = syncedAtRef.current;

    // No server clock to measure from yet, or nothing on screen that could
    // have gone stale. The second half is not just an optimisation: an empty
    // feed asking for revisions would fetch tombstones for messages it does
    // not hold and never displays.
    if (!since || !newestCursorRef.current) {
      return;
    }

    const result = await client
      .query(
        CampaignChatRevisionsSinceDocument,
        { campaignId, since, limit: pageSize },
        { requestPolicy: "network-only" },
      )
      .toPromise();

    const page = result.data?.campaignChatRevisionsSince;

    if (!page) {
      return;
    }

    // Advanced only on a successful read, so a failed catch-up leaves the
    // window open for the next one rather than silently skipping it.
    syncedAtRef.current = page.syncedAt;

    if (page.hasMore) {
      // More revisions than one page. Which messages they landed on is
      // unknowable from here, so reload rather than apply a partial set.
      refetch();
      return;
    }

    if (page.messages.length > 0) {
      setRevised((current) => [...current, ...page.messages]);
    }
  }, [campaignId, client, pageSize, refetch]);

  const catchUp = useCallback(async () => {
    // Fired first and not awaited together with the messages fetch below,
    // which returns early in the common case: revisions have to be asked for
    // whether or not anything new was said.
    void catchUpRevisions();

    const dropCursor = dropCursorRef.current;
    const after = dropCursor ?? newestCursorRef.current;

    // No cursor means one of two things. Still loading: the ordinary history
    // query is on its way and will see whatever was said, and asking for
    // "everything after nothing" would be a full-history replay. Loaded and
    // empty: then nothing will ever re-read it — a brand-new campaign's chat
    // stayed blank through a reconnect while the table talked — so read the
    // first page again.
    if (!after) {
      if (pageLoadedRef.current) {
        refetch();
        reexecuteUnreadQuery({ requestPolicy: "network-only" });
      }
      return;
    }

    const result = await client
      .query(
        CampaignChatMessagesSinceDocument,
        { campaignId, after, limit: pageSize },
        { requestPolicy: "network-only" },
      )
      .toPromise();

    const page = result.data?.campaignChatMessagesSince;

    if (!page) {
      return;
    }

    // Only once the gap has been read. A catch-up that failed (the API still
    // down when `online` fired) leaves the cursor for the next one: a live
    // message landing first would otherwise move the starting point past the
    // gap. A cursor set by a newer drop meanwhile is not this read's to clear.
    if (dropCursorRef.current === dropCursor) {
      dropCursorRef.current = undefined;
    }

    if (page.hasMore) {
      // The gap outran one page. Stitching this on would leave a hole in the
      // middle of the feed with no sign of it, so start clean instead.
      refetch();
      reexecuteUnreadQuery({ requestPolicy: "network-only" });
      return;
    }

    if (page.messages.length > 0) {
      setRecovered((current) => [...current, ...page.messages]);
      // The local unread count only tallies messages that arrived live, so
      // ones recovered here would never reach the badge — a laptop that slept
      // through five messages showed them in the feed and 0 on the icon. The
      // server's count applies the visibility filter this client can't.
      reexecuteUnreadQuery({ requestPolicy: "network-only" });
    }
  }, [
    campaignId,
    client,
    pageSize,
    refetch,
    catchUpRevisions,
    reexecuteUnreadQuery,
  ]);

  // The socket came back, so events were missed. Fill the gap.
  //
  // This used to infer a reconnection from the subscription's `error` setting
  // and then clearing, which was true of the SSE transport this hook was
  // written against: a dropped stream surfaced as an operation error, and urql
  // re-established it. It is not true of the WebSocket that replaced it —
  // graphql-ws retries *inside* the client and re-sends the subscription
  // itself, so `sink.error` is never called, `liveError` never sets, and the
  // detector never fired. lib/connectionStatus watches the socket directly,
  // which is the only layer that actually knows.
  useReconnectRefetch(
    useCallback(() => {
      if (!pause) {
        void catchUp();
      }
    }, [pause, catchUp]),
  );

  // This viewer's own role changed. The STORYTELLER channel is a role check
  // re-evaluated on read, so its history appears for someone just promoted
  // and must disappear for someone just demoted — neither of which a
  // forward-only catch-up can do. Reload the feed from the top. No
  // resources: useLiveRefresh treats the viewer's own MEMBER change as
  // relevant to every consumer.
  useLiveRefresh(
    NO_RESOURCES,
    useCallback(() => {
      if (!pause) {
        // At once, not when the reload lands: these may be lines the viewer
        // may no longer read.
        setLiveFloor(liveCountsRef.current);
        refetch();
        reexecuteUnreadQuery({ requestPolicy: "network-only" });
      }
    }, [pause, refetch, reexecuteUnreadQuery]),
  );

  // Kept alongside the reconnect signal, and only here. Everywhere else a wake
  // fires a liveness probe rather than a re-read, because an alt-tab is not a
  // reconnection and ~14 windows re-reading on every glance is a real cost. But
  // `catchUp` is a bounded delta query, not a page reload, and chat is the one
  // surface where a missed event is a lost sentence rather than a stale number.
  // Belt and braces is right for exactly this feed.
  useEffect(() => {
    if (pause) {
      return;
    }

    function onVisible() {
      if (document.visibilityState === "visible") {
        void catchUp();
      }
    }

    document.addEventListener("visibilitychange", onVisible);
    window.addEventListener("online", onVisible);

    return () => {
      document.removeEventListener("visibilitychange", onVisible);
      window.removeEventListener("online", onVisible);
    };
  }, [pause, catchUp]);

  const markRead = useCallback(() => {
    const newest = newestCursorRef.current;

    if (!newest) {
      return;
    }

    void markChatRead({ campaignId, cursor: newest }).then((result) => {
      // urql resolves a failed mutation. The server's mark did not move, so
      // the badge must not claim that it did.
      if (result.error) {
        return;
      }
      setReadMark((current) =>
        current?.campaignId === campaignId && current.cursor >= newest
          ? current
          : { campaignId, cursor: newest },
      );
      // The server is the authority on what "unread" means — it applies the
      // visibility filter this client cannot — so the local count is cleared
      // and then reconciled rather than assumed to be zero.
      reexecuteUnreadQuery({ requestPolicy: "network-only" });
    });
  }, [campaignId, markChatRead, reexecuteUnreadQuery]);

  const unread = useMemo(() => {
    const total = (unreadData?.unreadChatCount.count ?? 0) + liveUnread;
    return {
      count: Math.min(total, MAX_UNREAD_COUNT),
      capped:
        (unreadData?.unreadChatCount.capped ?? false) ||
        total > MAX_UNREAD_COUNT,
    };
  }, [unreadData, liveUnread]);

  return {
    messages,
    fetching: pageFetching,
    error: pageError,
    hasMore,
    loadMore,
    refetch,
    unread,
    markRead,
  };
}
