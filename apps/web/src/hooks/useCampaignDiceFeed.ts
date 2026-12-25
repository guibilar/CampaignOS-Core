import { useMemo, useState } from "react";
import type { CombinedError } from "urql";
import { useQuery, useSubscription } from "urql";

import { useReconnectRefetch } from "./useConnectionStatus";
import { useLiveRefresh } from "../lib/LiveUpdatesContext";

import {
  CampaignDiceRollsDocument,
  OnCampaignDiceRolledDocument,
} from "../gql/graphql";
import type {
  CampaignDiceRollsQuery,
  OnCampaignDiceRolledSubscription,
} from "../gql/graphql";

export type DiceRollRow =
  CampaignDiceRollsQuery["campaignDiceRolls"]["rolls"][number];

function accumulateRolls(
  rolls: DiceRollRow[] = [],
  response: OnCampaignDiceRolledSubscription,
): DiceRollRow[] {
  if (!response.campaignDiceRolled) {
    return rolls;
  }
  return [...rolls, response.campaignDiceRolled];
}

const SESSION_RESOURCES = ["SESSION"] as const;
const ENTITY_RESOURCES = ["ENTITY"] as const;

type RollKey = Pick<DiceRollRow, "createdAt" | "id">;

// Newest-first comparison on the server's own (createdAt, id) order.
function compareNewestFirst(a: RollKey, b: RollKey): number {
  return b.createdAt.localeCompare(a.createdAt) || b.id.localeCompare(a.id);
}

export interface UseCampaignDiceFeedOptions {
  campaignId: string;
  // Rolls fetched per page of history (also the page size loadMore appends).
  pageSize: number;
  // MobileDiceDrawer stays paused until its first open so a session that
  // never touches the drawer never pays for the query or the subscription.
  pause?: boolean;
}

export interface CampaignDiceFeed {
  // Newest first, deduplicated by id across the paged history and the live
  // subscription.
  rolls: DiceRollRow[];
  fetching: boolean;
  error: CombinedError | undefined;
  hasMore: boolean;
  // Loads the next older page, or retries the last page when it failed.
  loadMore: () => void;
  refetch: () => void;
}

// The campaign dice feed: campaignDiceRolls pages merged with the
// OnCampaignDiceRolled live push. DiceRollsWindow and MobileDiceDrawer used
// to each maintain their own copy of this join with different merge
// algorithms (the drawer prepended without sorting, so a page refetch could
// reorder around live rolls) — this is the window's Map-merge + createdAt
// sort, shared.
export function useCampaignDiceFeed({
  campaignId,
  pageSize,
  pause = false,
}: UseCampaignDiceFeedOptions): CampaignDiceFeed {
  // `cursor` is the `before` sent for the page being read: undefined for the
  // newest page, otherwise the previous page's `nextBefore`.
  const [cursor, setCursor] = useState<string | undefined>(undefined);

  const [
    { data: pageData, fetching: pageFetching, error: pageError, stale },
    reexecutePageQuery,
  ] = useQuery({
    query: CampaignDiceRollsDocument,
    variables: {
      campaignId,
      before: cursor,
      limit: pageSize,
    },
    pause,
    // Consumers unmount on close and remount on reopen, so cache-first
    // (urql's default) would keep serving whatever was cached from the last
    // time — cache-and-network shows that instantly but always fires a fresh
    // network fetch alongside it, so rolls made while closed show up right
    // away.
    requestPolicy: "cache-and-network",
  });

  // Seeded directly from whatever pageData the very first render already
  // has, so the initial page doesn't depend on the adjust-during-render
  // comparison below ever firing — it can't, since `lastPageData` also
  // starts out equal to that same first pageData (see React's docs on
  // "adjusting state when a prop changes" for why that's the correct
  // initial condition, not a bug: nothing has "changed" yet on mount).
  const [pageRolls, setPageRolls] = useState<DiceRollRow[]>(
    () => pageData?.campaignDiceRolls?.rolls ?? [],
  );
  const [hasMore, setHasMore] = useState(
    () => pageData?.campaignDiceRolls?.hasMore ?? true,
  );
  // Where the next older page starts, straight from the server rather than
  // the oldest roll loaded: the server can read past a run of rolls this
  // viewer may not see, and paging from the last *visible* roll re-read that
  // run forever — or, when it was the newest history, never paged at all.
  const [nextBefore, setNextBefore] = useState<string | null>(
    () => pageData?.campaignDiceRolls?.nextBefore ?? null,
  );
  // Set by refetch: the next newest page *replaces* everything held rather
  // than merging into it, so a roll that has since become hidden (its session
  // went PRIVATE, its NPC went Storyteller-only) drops out. Held until a
  // non-stale result lands, since cache-and-network delivers the cached page
  // first.
  const [replacing, setReplacing] = useState(false);
  // Set by refreshNewest: the next newest page replaces only the span of
  // history it covers, keeping every older page already loaded (see there).
  const [windowing, setWindowing] = useState(false);
  // Live rolls before this index are discarded: a refetch's first page
  // already contains every one of them that the viewer may still see.
  const [liveFloor, setLiveFloor] = useState(0);

  // Adjusting state during render (React's sanctioned alternative to an
  // effect for this) rather than in a useEffect: switching campaigns resets
  // pagination, and each newly arrived page folds into the accumulated
  // list, both before the next paint rather than one render late.
  const [lastCampaignId, setLastCampaignId] = useState(campaignId);
  const [lastPageData, setLastPageData] = useState(pageData);
  if (campaignId !== lastCampaignId) {
    setLastCampaignId(campaignId);
    setPageRolls([]);
    setCursor(undefined);
    setHasMore(true);
    setNextBefore(null);
    setLiveFloor(0);
    setReplacing(false);
    setWindowing(false);
  } else if (pageData !== lastPageData) {
    setLastPageData(pageData);
    if (pageData?.campaignDiceRolls) {
      const page = pageData.campaignDiceRolls;
      if (windowing && !replacing && cursor === undefined) {
        // The fresh newest page is authoritative for the span it covers:
        // rows in that span it no longer returns (hidden since) drop out,
        // and everything older than its oldest row is kept as loaded. A
        // complete page (no more history) covers everything.
        const oldest = page.rolls[page.rolls.length - 1];
        setPageRolls((current) => {
          const fresh = new Map(page.rolls.map((roll) => [roll.id, roll]));
          const kept = current.filter(
            (roll) =>
              !fresh.has(roll.id) &&
              page.hasMore &&
              oldest !== undefined &&
              compareNewestFirst(roll, oldest) > 0,
          );
          return [...page.rolls, ...kept];
        });
        if (!stale) {
          setWindowing(false);
        }
        // hasMore/nextBefore still describe the oldest page loaded, which
        // is where paging continues from — unless nothing older was held.
        if (!page.hasMore) {
          setHasMore(false);
          setNextBefore(null);
        }
      } else if (replacing && cursor === undefined) {
        setPageRolls(page.rolls);
        if (!stale) {
          setReplacing(false);
          // A full replace covers whatever a windowed refresh asked for.
          setWindowing(false);
        }
      } else {
        setPageRolls((current) => {
          const merged = new Map(current.map((roll) => [roll.id, roll]));
          for (const roll of page.rolls) {
            merged.set(roll.id, roll);
          }
          return [...merged.values()];
        });
      }
      if (!(windowing && !replacing && cursor === undefined)) {
        setHasMore(page.hasMore);
        setNextBefore(page.nextBefore ?? null);
      }
    }
  }

  const [{ data: liveData }] = useSubscription(
    {
      query: OnCampaignDiceRolledDocument,
      variables: { campaignId },
      pause,
    },
    accumulateRolls,
  );

  const rolls = useMemo(() => {
    const merged = new Map<string, DiceRollRow>();
    for (const roll of pageRolls) {
      merged.set(roll.id, roll);
    }
    for (const roll of (liveData ?? []).slice(liveFloor)) {
      merged.set(roll.id, roll);
    }
    // Ties break on id rather than being left to Map insertion order, which
    // is not stable across a refetch: two rolls made in the same millisecond
    // (a Storyteller rolling for a horde, an initiative pass) could otherwise
    // swap places between renders for no reason the reader can see. This is
    // the cheap half of what the chat feed does — it sorts on a server-issued
    // `<iso>|<id>` cursor. Dice pages by (createdAt, id) descending too, so
    // this order and the server's agree on ties as well.
    return [...merged.values()].sort(compareNewestFirst);
  }, [pageRolls, liveData, liveFloor]);

  // Re-reads the newest page and lets it replace what is held (see
  // `replacing`) instead of blanking the list first, so the log doesn't
  // flash empty on every refresh.
  function refetch() {
    setReplacing(true);
    setLiveFloor(liveData?.length ?? 0);
    setHasMore(true);
    setNextBefore(null);
    if (cursor === undefined) {
      reexecutePageQuery({ requestPolicy: "network-only" });
    } else {
      setCursor(undefined);
    }
  }

  // A lighter re-read for entity changes. Every entity save pings — each HP
  // write mid-combat — and a full refetch on each one snapped a reader
  // scrolled back through history to the newest page and dropped what they
  // had loaded. This re-reads only the newest page and lets it replace the
  // span it covers, so a roll there whose NPC has just been hidden still
  // drops out, while older loaded pages stay put.
  //
  // Live rolls are folded into the held history first and the live floor
  // moved past them, so the fresh page judges them like any other loaded
  // row. Left in the live list they were merged in on every render whatever
  // the page said, and a roll for an NPC the Storyteller had just hidden stayed
  // on players' screens until a reload. One older than the fresh page's
  // oldest row is kept, the same as an older loaded page — the page doesn't
  // cover it, so it has nothing to say about it.
  function refreshNewest() {
    const pendingLive = (liveData ?? []).slice(liveFloor);
    if (pendingLive.length > 0) {
      setPageRolls((current) => {
        const merged = new Map(current.map((roll) => [roll.id, roll]));
        for (const roll of pendingLive) {
          merged.set(roll.id, roll);
        }
        return [...merged.values()];
      });
    }
    setLiveFloor(liveData?.length ?? 0);
    setWindowing(true);
    if (cursor === undefined) {
      reexecutePageQuery({ requestPolicy: "network-only" });
    } else {
      setCursor(undefined);
    }
  }

  // The dice log pages backwards from now, so re-reading the first page is a
  // complete catch-up for a gap of any size: anything rolled while the socket
  // was down is newer than what this client holds.
  useReconnectRefetch(() => {
    if (!pause) {
      refetch();
    }
  });

  // Which rolls a viewer may see depends on the session and entity each was
  // made for, and those change under it: a session made PRIVATE, an NPC made
  // Storyteller-only. Rolls already on screen were filtered when they
  // arrived, so they have to be re-read for the change to take them away.
  // Skipped while paused: a paused consumer (the unopened mobile drawer) has
  // nothing on screen, and re-executing would run the query it is avoiding.
  useLiveRefresh(SESSION_RESOURCES, () => {
    if (!pause) {
      refetch();
    }
  });
  useLiveRefresh(ENTITY_RESOURCES, () => {
    if (!pause) {
      refreshNewest();
    }
  });

  function loadMore() {
    if (pageFetching) {
      return;
    }
    // The page asked for last never arrived, so ask for it again. Setting the
    // same cursor would send nothing.
    if (pageError) {
      reexecutePageQuery({ requestPolicy: "network-only" });
      return;
    }
    if (!hasMore || nextBefore === null) {
      return;
    }
    setCursor(nextBefore);
  }

  return {
    rolls,
    fetching: pageFetching,
    error: pageError,
    hasMore,
    loadMore,
    refetch,
  };
}
