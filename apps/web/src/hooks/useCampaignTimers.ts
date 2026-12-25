import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useQuery, useSubscription } from "urql";

import { useReconnectRefetch } from "./useConnectionStatus";
import { useLiveRefresh } from "../lib/LiveUpdatesContext";
import type { CombinedError } from "urql";

import {
  CampaignTimersDocument,
  OnCampaignTimerChangedDocument,
} from "../gql/graphql";
import type { OnCampaignTimerChangedSubscription } from "../gql/graphql";
import type { CampaignTimerView } from "../lib/campaignTimers";
import { mergeTimerOverrides, serverOffsetMs } from "../lib/campaignTimers";

// Fine enough that a seconds readout never visibly stutters, coarse enough
// not to be an animation loop. `useClock`'s 15s tick is the precedent for a
// shared interval; a stopwatch just needs a finer one. Deliberately not
// requestAnimationFrame: nothing here moves between whole seconds.
const TICK_MS = 250;

// Keyed by timer id; null means "this timer is gone for me" — either really
// deleted, or hidden from this viewer by a Storyteller (the server sends both
// as DELETED, see the timers module's Subscription resolver).
type TimerOverrides = Record<string, CampaignTimerView | null>;

export interface UseCampaignTimersResult {
  timers: CampaignTimerView[];
  /**
   * Server time right now, in epoch milliseconds, corrected for this device's
   * clock offset. Pass it to every helper in `lib/campaignTimers` — reading
   * `Date.now()` directly there would make a player with a fast laptop see a
   * different countdown from everyone else at the table.
   */
  serverNowMs: number;
  /**
   * Whether `serverNowMs` has been corrected against a fresh server reading
   * yet. Until it has, it is the local clock — and a device that runs slow
   * reads an already-overrun clock as not yet expired, then expired one
   * render later. An edge detector (auto-advance, the completion chime) that
   * seeded itself from that first reading saw a crossing that happened
   * before the page loaded. They wait for this instead.
   */
  anchored: boolean;
  fetching: boolean;
  error?: CombinedError;
  /** Whether the list has been read at all, so an `error` is a failed refresh. */
  loaded: boolean;
  refetch: () => void;
}

/**
 * The single source of timer state for both surfaces (the Timers window and
 * the taskbar pill), so they can never disagree.
 *
 * Query plus subscription, merged last-write-wins per timer — the same shape
 * `CombatWindow` uses for plugin state, extended from one value to a keyed
 * collection. The query is what makes a reload or a late join correct; the
 * subscription is what keeps it correct afterwards.
 */
export function useCampaignTimers(
  campaignId: string | undefined,
): UseCampaignTimersResult {
  const [{ data, fetching, error, stale }, reexecute] = useQuery({
    query: CampaignTimersDocument,
    variables: { campaignId: campaignId ?? "" },
    pause: !campaignId,
    requestPolicy: "cache-and-network",
  });

  const [{ data: overrides }] = useSubscription<
    OnCampaignTimerChangedSubscription,
    TimerOverrides
  >(
    {
      query: OnCampaignTimerChangedDocument,
      variables: { campaignId: campaignId ?? "" },
      pause: !campaignId,
    },
    // Accumulating, unlike CombatWindow's `(_previous, response) => response`:
    // events here describe individual timers, so each one has to be folded in
    // rather than replacing what the others said.
    (previous, response) => {
      const event = response.campaignTimerChanged;

      // null means the server dropped this event for us — we were removed,
      // demoted or banned since the stream opened, or the timer is one this
      // role may not see. Keep what we already had rather than folding in
      // nothing.
      if (!event) {
        return previous ?? {};
      }

      return {
        ...(previous ?? {}),
        [event.timerId]: event.kind === "DELETED" ? null : event.timer,
      };
    },
  );

  // The overrides as they stood when the last reconnect re-read was issued.
  // urql keeps a subscription's accumulated data across a socket reconnect,
  // so without this every event from before the drop would keep winning over
  // the catch-up query — see mergeTimerOverrides.
  const [superseded, setSuperseded] = useState<TimerOverrides>({});
  // The snapshot a reconnect took, waiting for its re-read to land. Marking
  // it superseded straight away blanked out every live event while the
  // re-read was in flight — and kept them blanked if it failed — leaving only
  // the original query's view, so timers created since the page loaded
  // vanished. Committed once the query hands back data other than what it
  // held when the catch-up began. Only sets state while one is pending, so a
  // `data` reference that changes on every render cannot loop.
  const [pendingCatchUp, setPendingCatchUp] = useState<{
    overrides: TimerOverrides;
    since: typeof data;
  } | null>(null);
  if (pendingCatchUp && data && data !== pendingCatchUp.since) {
    setSuperseded(pendingCatchUp.overrides);
    setPendingCatchUp(null);
  }

  // The server instant a fresh query result describes, so an override for a
  // timer it no longer lists (deleted, or hidden from a role this viewer was
  // demoted to — events the subscription drops) is not kept on screen. Only a
  // fresh result, never a cached one, and only when it lists something to
  // read the instant from.
  const queryServerNow = !stale
    ? data?.campaignTimers[0]?.serverNow
    : undefined;
  const queryAsOfMs =
    queryServerNow !== undefined ? Date.parse(queryServerNow) : undefined;

  const timers = useMemo(
    () =>
      mergeTimerOverrides(
        data?.campaignTimers ?? [],
        overrides ?? {},
        superseded,
        queryAsOfMs !== undefined && !Number.isNaN(queryAsOfMs)
          ? queryAsOfMs
          : undefined,
      ),
    [data, overrides, superseded, queryAsOfMs],
  );

  // The clock is state, not a value read during render: `Date.now()` is
  // impure and would make this component's output depend on when React
  // happened to render it. Both pieces are written from effects — the tick
  // below, and the offset whenever fresh data lands — so render itself is a
  // pure function of them.
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [offsetMs, setOffsetMs] = useState(0);
  const [anchored, setAnchored] = useState(false);

  // Anchored only on a fresh reading. Under cache-and-network a window
  // mounted late is first handed the cached result, whose `serverNow` is as
  // old as the page; pairing it with today's `Date.now()` made every running
  // clock read short by however long the page had been open, until the
  // network answer landed. Live events are always fresh, so once any has
  // arrived the merged list is safe to anchor on even while a re-read is
  // still in flight.
  const anchorable =
    !stale || (overrides !== undefined && Object.keys(overrides).length > 0);
  // The newest server instant any listed timer carries — never just the
  // first one's. Every timer row has its own `serverNow` (the instant the
  // payload that delivered it was written), and an override that arrived half
  // an hour ago keeps its half-hour-old reading. Anchoring on `timers[0]`
  // meant deleting or hiding the first timer handed the anchor to the next
  // one's older instant, and the offset jumped backwards: countdowns gained
  // time, the expiry chime and round auto-advance fired late.
  const newestServerNow = useMemo(() => {
    if (!anchorable) {
      return undefined;
    }

    let newest: string | undefined;
    let newestMs = Number.NEGATIVE_INFINITY;

    for (const timer of timers) {
      const ms = Date.parse(timer.serverNow);

      if (!Number.isNaN(ms) && ms > newestMs) {
        newestMs = ms;
        newest = timer.serverNow;
      }
    }

    return newest;
  }, [anchorable, timers]);

  // The server instant the offset was last anchored on. A reading is only
  // re-anchored on when it is strictly newer: an older one (the newest timer
  // went away and the next-newest is all that is left) says nothing the
  // current offset does not already know better.
  const lastAnchoredMsRef = useRef<number | undefined>(undefined);

  // Re-anchoring against the server is "subscribe for updates from an external
  // system, calling setState when it changes" — the case
  // react-hooks/set-state-in-effect itself calls out as fine. The external system here is the server's clock, and the update has to be
  // synchronous: deferring it to the next tick would render a
  // just-started timer at a reading up to 250ms stale, on the one frame a
  // Storyteller is looking at it. Same treatment as MobileStatusBar's roll
  // banner and DesktopBoard's layout sync.
  useEffect(() => {
    if (!newestServerNow) {
      return;
    }

    const newestMs = Date.parse(newestServerNow);
    const lastAnchoredMs = lastAnchoredMsRef.current;

    if (lastAnchoredMs !== undefined && !(newestMs > lastAnchoredMs)) {
      return;
    }

    lastAnchoredMsRef.current = newestMs;

    const clientNow = Date.now();
    setOffsetMs(serverOffsetMs(newestServerNow, clientNow));

    setNowMs(clientNow);
    setAnchored(true);
  }, [newestServerNow]);

  const anyRunning = timers.some((timer) => timer.state === "RUNNING");

  useEffect(() => {
    // Only wake the tab while something is actually moving. A table with
    // three paused timers should cost nothing — and a stopped timer's reading
    // doesn't depend on the current instant anyway, so freezing the clock
    // while nothing runs is not just cheap but correct.
    if (!anyRunning) {
      return;
    }

    const interval = setInterval(() => setNowMs(Date.now()), TICK_MS);

    return () => clearInterval(interval);
  }, [anyRunning]);

  const refetch = useCallback(
    () => reexecute({ requestPolicy: "network-only" }),
    [reexecute],
  );

  // A timer created, deleted or retargeted while the socket was down never
  // reached this client, and unlike the running reading — which every client
  // re-derives from `serverNow` and so self-heals — a missed CREATE or DELETE
  // does not. Re-read on the way back.
  const catchUp = useCallback(() => {
    setPendingCatchUp({ overrides: overrides ?? {}, since: data });
    refetch();
  }, [data, overrides, refetch]);

  useReconnectRefetch(catchUp);

  // A role change moves which timers this viewer may see, and nothing on the
  // timer channel says so: a hidden timer is never sent as DELETED to someone
  // who could see it a moment ago, so a demoted Storyteller kept it frozen on
  // screen. Re-read as a catch-up so the stale overrides are dropped too.
  useLiveRefresh(["MEMBER"], catchUp);

  return {
    timers,
    serverNowMs: nowMs + offsetMs,
    anchored,
    fetching,
    error,
    loaded: Boolean(data),
    refetch,
  };
}
