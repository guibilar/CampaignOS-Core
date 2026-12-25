import { useCallback, useMemo, useState } from "react";
import { useQuery } from "urql";
import type { CombinedError, UseQueryExecute } from "urql";
import type { TypedDocumentNode } from "@graphql-typed-document-node/core";

/**
 * The server's hard per-request page size for the paged lists (`notes`,
 * `entities`). A page of exactly this many rows may be followed by more; a
 * shorter page is the end.
 */
export const LIST_PAGE_SIZE = 500;

interface Tail<TItem> {
  /** Signature of the first page (and refresh count) this state is for. */
  forKey: string;
  items: TItem[];
  /** Cursor past the last row loaded so far; null once the last page arrived. */
  cursor: string | null;
  /**
   * Whether page one had arrived when this generation began. A generation
   * that started without it has no tail to speak of yet, so even once its
   * cursor is null it is "never loaded", not "loaded and empty".
   */
  loaded: boolean;
  /**
   * The previous generation's complete tail, shown in place of this one until
   * this one finishes loading. Null on the very first load, which grows page by
   * page instead.
   */
  previous: TItem[] | null;
}

export interface UseAllPagesResult<TData> {
  data: TData | undefined;
  fetching: boolean;
  error: CombinedError | undefined;
}

interface Options<
  TData,
  TItem extends { id: string },
  TVars extends Record<string, unknown>,
  TCursor extends string,
> {
  document: TypedDocumentNode<TData, TVars>;
  /** Everything the query takes except the cursor variable. */
  variables: NoInfer<Omit<TVars, TCursor>>;
  pause?: boolean;
  /**
   * Name of the cursor variable. Defaults to `after`; a query that nests two
   * paged lists names one cursor variable per list.
   */
  cursorVariable?: TCursor;
  /** The list a page carries. */
  select: (data: TData) => TItem[];
  /**
   * The combined result in the shape callers expect from the single query:
   * every row loaded so far, and the first page's own data (for the parts of a
   * nested query that are not this list).
   */
  combine: (items: TItem[], head: TData) => TData;
  /**
   * The `after` value that continues past a row. Defaults to its id. `entities`
   * passes `Entity.pageCursor` instead: the API looks a bare-id cursor up
   * through the viewer's visibility, so a walk whose last row was hidden
   * mid-walk failed with "Invalid pagination cursor". Like `select`, a
   * module-level function at the call site.
   */
  cursorOf?: (item: TItem) => string;
}

const byId = (item: { id: string }) => item.id;

function nextCursor<TItem extends { id: string }>(
  items: TItem[],
  cursorOf: (item: TItem) => string,
): string | null {
  return items.length >= LIST_PAGE_SIZE
    ? cursorOf(items[items.length - 1])
    : null;
}

/**
 * Every row of a cursor-paged campaign list, however many there are.
 *
 * The API pages these lists (500 per request, visibility applied before the
 * limit). Components here want the whole list — search, the explorer tree and
 * the pickers all reach into all of it — so this pages through instead of
 * settling for the first page: the first page loads exactly as the single
 * query used to, and while the last page received was full, the next one is
 * requested with `after` = its last row's cursor (its id, unless `cursorOf`
 * says otherwise). Returns the same `[result, reexecute]`
 * shape as `useQuery`, so call sites swap one line.
 *
 * `data` grows as pages arrive (the list is usable immediately); `fetching`
 * stays true until the last page lands.
 */
export function useAllPages<
  TData,
  TItem extends { id: string },
  TVars extends Record<string, unknown>,
  TCursor extends string = "after",
>({
  document,
  variables,
  pause = false,
  cursorVariable = "after" as TCursor,
  select,
  combine,
  cursorOf = byId,
}: Options<TData, TItem, TVars, TCursor>): [
  UseAllPagesResult<TData>,
  UseQueryExecute,
] {
  const [head, reexecuteHead] = useQuery({
    query: document,
    variables: variables as TVars,
    pause,
  });
  const headItems = head.data ? select(head.data) : undefined;
  const [tail, setTail] = useState<Tail<TItem>>({
    forKey: "",
    items: [],
    cursor: null,
    loaded: false,
    previous: null,
  });
  // Bumped by every explicit refresh. A refresh after a mutation is a
  // network-only re-read of page one, and the later pages would otherwise be
  // served stale from the cache, so it is also part of the later pages'
  // request context.
  const [refreshes, setRefreshes] = useState(0);
  // Every completed first-page read counts, not only an explicit refresh.
  // urql re-reads page one on its own after a mutation that returns this
  // list's type (the result goes stale, then fresh), but the later pages are
  // paused once loaded — so a rename or a new row past row 500, which leaves
  // page one's length and edge ids as they were, stayed stale until a reload.
  // Keyed on the read finishing rather than on result identity, which some
  // query layers do not keep stable between renders.
  const headBusy = head.fetching || Boolean(head.stale);
  const [headWasBusy, setHeadWasBusy] = useState(headBusy);
  const [headReads, setHeadReads] = useState(0);
  if (headBusy !== headWasBusy) {
    setHeadWasBusy(headBusy);
    if (!headBusy) {
      setHeadReads((n) => n + 1);
    }
  }
  const headKey = `${refreshes}|${headReads}|${headItems ? `${headItems.length}|${headItems[0]?.id}|${headItems[headItems.length - 1]?.id}` : "none"}`;

  // State derived from props/query results is adjusted during render (the
  // pattern React documents for this) rather than in an effect, so the
  // intermediate "first page arrived, tail not reset yet" frame never paints.
  //
  // Stale-while-revalidate: every completed first-page read starts a new
  // generation, and a campaign-wide ping (an HP change in combat) is enough
  // to cause one. Clearing the tail there dropped every row past 500 until the
  // later pages were fetched again — a graph lost those nodes, and the
  // positions they had been dragged to, on every ping. The last complete tail
  // stays on screen until the new one has fully arrived.
  //
  // A generation that finished loading replaces the stand-in outright, even
  // when its tail came back empty: that is the server saying there are no rows
  // past page one any more, and keeping an older, longer snapshot would bring
  // deleted rows back on the next re-read. Only a generation that never loaded
  // (the initial state, or one that began before page one arrived) leaves the
  // stand-in as it was — treating its empty "complete" tail as the previous
  // one hid the first load's later pages until the very last one landed.
  if (tail.forKey !== headKey) {
    const completed = tail.loaded && tail.cursor === null;
    setTail({
      forKey: headKey,
      items: [],
      cursor: headItems ? nextCursor(headItems, cursorOf) : null,
      loaded: headItems !== undefined,
      previous: completed
        ? tail.items.length > 0
          ? tail.items
          : null
        : tail.previous,
    });
  }

  const context = useMemo(
    () => ({
      requestPolicy: "network-only" as const,
      generation: `${refreshes}|${headReads}`,
    }),
    [refreshes, headReads],
  );
  const [tailResult] = useQuery({
    query: document,
    variables: { ...variables, [cursorVariable]: tail.cursor } as TVars,
    pause: pause || tail.cursor === null,
    context,
  });

  const tailItems = tailResult.data ? select(tailResult.data) : undefined;
  if (
    tail.cursor !== null &&
    tail.forKey === headKey &&
    !tailResult.fetching &&
    // A failed read can still carry the last good page (lastGoodDataExchange).
    // It is not this generation's answer — see `tailError` below.
    !tailResult.error &&
    tailItems &&
    // Data for a previous cursor (or generation) is not this page.
    (tailResult.operation?.variables as Record<string, unknown> | undefined)?.[
      cursorVariable
    ] === tail.cursor
  ) {
    setTail({
      ...tail,
      items: [...tail.items, ...tailItems],
      cursor: nextCursor(tailItems, cursorOf),
    });
  }

  // With no later pages (the common case) the first page's own data is
  // returned as-is, so consumers keep referential stability exactly as with a
  // plain useQuery. `combine`/`select` are module-level functions at the call
  // sites, so they are not dependencies.
  //
  // While a refreshed tail is still loading, the previous complete one stands
  // in for it — but only when page one still ends in a full page (a shorter
  // one means the list now ends there), and minus any row page one now holds
  // itself, so a row that moved up across the boundary isn't listed twice.
  //
  // A failed later page ends the stand-in: the previous tail is a snapshot
  // nothing will refresh now, and showing it beside the error kept rows the
  // server may already have hidden or deleted. What this generation did load
  // stays.
  const tailError = tail.cursor !== null ? tailResult.error : undefined;
  const shownTail =
    tail.cursor !== null && tail.previous !== null && !tailError
      ? tail.previous
      : tail.items;
  const data = useMemo<TData | undefined>(() => {
    if (!head.data || !headItems || shownTail.length === 0) {
      return head.data;
    }
    const onFirstPage = new Set(headItems.map((item) => item.id));
    const rest = shownTail.filter((item) => !onFirstPage.has(item.id));
    return rest.length > 0
      ? combine([...headItems, ...rest], head.data)
      : head.data;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [head.data, shownTail]);

  const reexecute = useCallback<UseQueryExecute>(
    (opts) => {
      setRefreshes((n) => n + 1);
      reexecuteHead(opts);
    },
    [reexecuteHead, setRefreshes],
  );

  return [
    {
      data,
      fetching: head.fetching || (tail.cursor !== null && !tailError),
      error: head.error ?? tailError,
    },
    reexecute,
  ];
}
