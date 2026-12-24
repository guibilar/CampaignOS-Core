import { createContext, useContext, useEffect, useMemo, useRef } from "react";
import { useSubscription } from "urql";

import { useConnectionStatus } from "../hooks/useConnectionStatus";

import { OnCampaignDataChangedDocument } from "../gql/graphql";
import type {
  CampaignDataAction,
  CampaignDataResource,
  OnCampaignDataChangedSubscription,
} from "../gql/graphql";

/**
 * The campaign's "something changed" wire, and the one place a window has to
 * touch to stop going stale.
 *
 * The server sends a ping, not a row — see the `campaignDataChanged` schema
 * docs for why one channel serves eleven surfaces. So this side does the other
 * half: it turns "a note changed" into "re-run the query you already have".
 * A window opts in with one line —
 *
 *   useLiveRefresh(["COUNTER"], refetch);
 *
 * — and keeps its existing query, its existing loading state and its existing
 * manual refresh button. Nothing about how a window reads its data changes;
 * what changes is who decides when to read it again.
 *
 * Deliberately NOT how the live surfaces work. Chat, dice, timers, the
 * soundscape and combat each hold their own subscription carrying their own
 * rows, because their state is continuous and a re-read would be both slower
 * and lossy. This exists for everything else — the material somebody edits a
 * handful of times an hour, where a re-read is exactly right and a bespoke
 * channel per kind was never going to be built.
 */

export interface LiveChange {
  /** Position in this connection's stream; see `LiveUpdatesValue.seq`. */
  seq: number;
  resource: CampaignDataResource;
  action: CampaignDataAction;
  /**
   * The row that changed, or null for "one of this kind did, and you are not
   * being told which" — a mutation that restated a set, or a row this member
   * may not read. Either way the honest reading is "re-read this kind", which
   * is what `useLiveRefresh` does with it.
   */
  id: string | null;
  actorUserId: string | null;
}

export interface LiveUpdatesValue {
  /**
   * How many changes have arrived on this connection. The whole point of
   * counting rather than just handing over the latest event: a consumer
   * compares it against what it last acted on, so two changes landing in one
   * React batch cannot collapse into one refetch decision.
   */
  seq: number;
  /**
   * The recent tail of the stream, oldest first, bounded by CHANGE_LOG_LIMIT.
   * A consumer reads the slice it has not seen; if the log has already rolled
   * past that, `seq` still says how much it missed.
   */
  changes: readonly LiveChange[];
  /**
   * The signed-in member this stream belongs to. A MEMBER change naming them
   * — promoted, demoted — moves what *every* read is allowed to return, so
   * useLiveRefresh treats it as relevant to every window, not only to the
   * ones that render members. Without it a promoted Player's open Explorer
   * never showed the Storyteller-only entities their new role could read,
   * and — worse — a demoted Storyteller's open windows kept showing hidden
   * entities, notes and events until each was refreshed by hand.
   */
  viewerId?: string | null;
}

// Long enough that a consumer which re-renders at any sane rate never misses a
// window, short enough that a busy session cannot grow it without bound. A
// consumer that does fall behind is not left wrong — it re-reads
// unconditionally, see useLiveRefresh.
const CHANGE_LOG_LIMIT = 100;

// Module-level so "no provider" and "nothing has happened yet" are the same
// stable object identity, and neither re-runs a consumer's effect.
const NO_CHANGES: LiveUpdatesValue = { seq: 0, changes: [] };

export const LiveUpdatesContext = createContext<LiveUpdatesValue | null>(null);

/**
 * Opens the campaign's change stream. Owned once by CampaignDesktopPage, for
 * the same reason the chat feed is: DesktopBoard unmounts a minimized window's
 * content, so a subscription held by a window would go deaf the moment it was
 * rolled down to the taskbar — which is precisely when its data is most likely
 * to be changing under it.
 */
export function useCampaignLiveUpdates(
  campaignId: string,
  viewerId: string | null = null,
): LiveUpdatesValue {
  // How far to jump the stream for one reconnection. See the `useMemo` below:
  // the number has to exceed what the log can account for, and CHANGE_LOG_LIMIT
  // is exactly that boundary.
  const { resumes } = useConnectionStatus();
  const [{ data }] = useSubscription<
    OnCampaignDataChangedSubscription,
    LiveUpdatesValue
  >(
    {
      query: OnCampaignDataChangedDocument,
      variables: { campaignId },
      pause: !campaignId,
    },
    // Accumulating, like useCampaignTimers' reducer rather than
    // useCombatStateJson's replace-with-latest: each event is its own fact,
    // and a consumer that renders once per batch has to be able to see all of
    // the facts in that batch, not only the last one.
    (previous, response) => {
      const event = response.campaignDataChanged;

      // null means the server dropped this event for us — removed, demoted or
      // banned since the stream opened. Keep what we had; do not invent a
      // change.
      if (!event) {
        return previous ?? NO_CHANGES;
      }

      const seq = (previous?.seq ?? 0) + 1;

      return {
        seq,
        // `seq` last: it is this client's numbering, and nothing the server
        // sends may override it.
        changes: [...(previous?.changes ?? []), { ...event, seq }].slice(
          -CHANGE_LOG_LIMIT,
        ),
      };
    },
  );

  // Folding reconnections into the same stream the windows already watch.
  //
  // The pub/sub has no replay, so a socket that dropped and came back missed an
  // unknown number of changes — which is precisely the case `useLiveRefresh`
  // already handles, in the branch that fires when the bounded log cannot
  // account for the distance travelled. So rather than a second recovery path
  // with its own rules, a reconnection is reported *as* that: a jump the log
  // cannot explain.
  //
  // Both halves have to move. Advancing `seq` alone would fire once and then
  // break the resource filter permanently: every consumer's `seenRef` would sit
  // above every entry's `seq`, so `fresh` would be empty forever and every
  // window would re-read on every unrelated change for the rest of the session.
  // Offsetting the entries by the same amount keeps `seq` and the log in the
  // same coordinate system, so the next real change lands with
  // `fresh.length === seq - from` and falls through to the ordinary filter.
  //
  // CHANGE_LOG_LIMIT + 1 rather than 1, for the same reason: it is the smallest
  // jump the log provably cannot account for, and it is also the truth — a
  // reconnection means "more than I can tell you about".
  const offset = resumes * (CHANGE_LOG_LIMIT + 1);

  return useMemo(() => {
    const base = data ?? NO_CHANGES;

    // Nothing has reconnected: hand back the same object identity, which is
    // what keeps "no provider" and "nothing has happened yet" from re-running
    // every consumer's effect.
    if (offset === 0) {
      return viewerId ? { ...base, viewerId } : base;
    }

    return {
      seq: base.seq + offset,
      changes: base.changes.map((change) => ({
        ...change,
        seq: change.seq + offset,
      })),
      ...(viewerId ? { viewerId } : {}),
    };
  }, [data, offset, viewerId]);
}

export interface LiveRefreshOptions {
  /**
   * Narrow to one row — for a window showing a single entity, note or event.
   *
   * A change that names no id still matches: null means "you are not being
   * told which one", so a window that ignored it would be exactly the window
   * that goes stale when a Storyteller hides the thing it is showing.
   */
  id?: string | null;
  /**
   * Narrow to a set of rows — for a window that renders several (a note's
   * linked entities). Same null-id rule as `id`; an empty set still matches
   * an id-less change. Ignored when `id` is given.
   */
  ids?: ReadonlySet<string>;
  /**
   * Whether a change that names no id matches. On by default, for the reason
   * `id` gives. Turn it off only where no row this window renders could be
   * the unnamed one — a note window watching ENTITY changes while it links to
   * no entities: during a fight a Player's stream is full of id-less writes
   * to concealed combatants, and each one re-read every open note.
   */
  unnamed?: boolean;
  /**
   * Coalesce matching changes into one `refetch` this many milliseconds
   * after the last of them, instead of one per change. A re-read the stream
   * forces (a reconnect, a bounded log overrun) is not delayed.
   */
  debounceMs?: number;
  /** Ignore changes this client caused. Off by default; see below. */
  ignoreOwnChanges?: boolean;
  /** This member's user id, required when `ignoreOwnChanges` is set. */
  currentUserId?: string | null;
}

/**
 * Re-runs `refetch` when the campaign's live stream says something this window
 * renders has changed.
 *
 * A no-op with no provider above it — which is what keeps every existing
 * window test, which mounts its window directly under a mocked urql client,
 * working untouched.
 *
 * `ignoreOwnChanges` is off by default on purpose. A client's own mutation
 * usually updates its cache already, so the echo is a redundant read rather
 * than a wrong one — while suppressing it is only correct for a window that
 * really did apply the whole change locally. Opt in where that is true; do not
 * make it the default and quietly desynchronise a window that did not.
 */
export function useLiveRefresh(
  resources: readonly CampaignDataResource[],
  refetch: () => void,
  options: LiveRefreshOptions = {},
): void {
  const live = useContext(LiveUpdatesContext) ?? NO_CHANGES;
  const { seq, changes, viewerId } = live;
  const {
    id,
    ids,
    unnamed = true,
    debounceMs,
    ignoreOwnChanges,
    currentUserId,
  } = options;

  // Where this consumer has caught up to. Seeded with the stream's current
  // position rather than zero: a window opened mid-session has just read the
  // data, so the changes that arrived before it existed are already in what it
  // is showing.
  const seenRef = useRef(seq);

  // The pending coalesced re-read, and the latest refetch for it to call.
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const refetchRef = useRef(refetch);
  useEffect(() => {
    refetchRef.current = refetch;
  }, [refetch]);
  useEffect(
    () => () => {
      if (timerRef.current) clearTimeout(timerRef.current);
    },
    [],
  );

  useEffect(() => {
    if (seq === seenRef.current) {
      return;
    }

    const from = seenRef.current;
    seenRef.current = seq;

    const fresh = changes.filter((change) => change.seq > from);

    // The log is bounded, so a consumer that fell far enough behind cannot
    // know what it missed. Re-reading unconditionally is the only honest
    // answer — the alternative is a window that is confidently stale.
    if (fresh.length < seq - from) {
      refetch();

      return;
    }

    const relevant = fresh.some((change) => {
      // The viewer's own role changed: every read may now answer differently.
      if (viewerId && change.resource === "MEMBER" && change.id === viewerId) {
        return true;
      }

      if (!resources.includes(change.resource)) {
        return false;
      }

      if (
        ignoreOwnChanges &&
        change.actorUserId &&
        change.actorUserId === currentUserId
      ) {
        return false;
      }

      // A null id is "which one is not being said", which cannot be ruled out
      // by an id filter — see LiveRefreshOptions.id.
      if (!change.id) {
        return unnamed;
      }
      if (id) {
        return change.id === id;
      }
      return ids ? ids.has(change.id) : true;
    });

    if (!relevant) {
      return;
    }
    if (debounceMs === undefined || debounceMs <= 0) {
      refetch();
      return;
    }
    if (timerRef.current) clearTimeout(timerRef.current);
    timerRef.current = setTimeout(() => {
      timerRef.current = null;
      refetchRef.current();
    }, debounceMs);
  }, [
    seq,
    changes,
    viewerId,
    resources,
    refetch,
    id,
    ids,
    unnamed,
    debounceMs,
    ignoreOwnChanges,
    currentUserId,
  ]);
}
