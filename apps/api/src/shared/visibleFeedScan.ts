/**
 * The bounded refill scan behind every feed that filters by visibility *after*
 * it reads: party chat (history, reconnect catch-up, revision catch-up) and the
 * campaign dice log.
 *
 * WHY IT EXISTS. Filtering a page after fetching it, and reporting the
 * *unfiltered* `hasMore` alongside, turns the pair into a counter for hidden
 * rows: ask for 50, get 4 back with `hasMore: true`, and you have learned that
 * 46 rows exist in that window that are not for you. Page the cursor and you
 * can measure how much a Storyteller is whispering or rolling behind the
 * screen, and when.
 *
 * So the scan keeps reading until the *filtered* page is full, and both halves
 * of the answer then describe the same filtered feed: a short page means the
 * feed ran out, not that something was withheld.
 *
 * WHY THE BOUND IS A FIXED ROW COUNT. The refill has to be bounded — a feed
 * whose recent rows are nearly all hidden would otherwise walk the whole table
 * on one request. The bound is `maxRowsExamined` rows read in `pageSize`
 * chunks, and neither may follow the caller's `limit`: when the bound was "four
 * reads of `limit` rows", an empty page with `hasMore: true` at `limit: 1`
 * meant "at least four hidden rows sit right here". With a fixed budget the
 * only thing an exhausted scan can say is "a few hundred consecutive rows here
 * are not yours", whatever the caller asks for.
 *
 * WHAT `hasMore` MEANS. `visible.length > limit` (the last read overshot with
 * visible rows, which are dropped) OR the last read reported rows beyond the
 * point the scan *stopped reading*. It is never a statement about rows the
 * viewer was refused — those have already been read past. Exhausting the
 * budget is the single case where a short page still comes back with
 * `hasMore: true`.
 *
 * WHERE THE NEXT PAGE STARTS (`resume`). Only a feed that is paged onwards
 * uses this; a catch-up ignores it.
 *  - Page filled: the last row *returned* — something the viewer already holds.
 *    Never a hidden row read past it, whose position would tell the viewer a
 *    hidden row exists and exactly when. Dropped surplus and the hidden rows
 *    after it are simply read again.
 *  - Budget ran out before the page filled: resuming from the last visible row
 *    would re-read the same hidden run forever, so the position is the last
 *    row *examined*. That row may be hidden, so the caller must not hand its
 *    position out in the clear (`kind: "lastExamined"` — the GraphQL layer
 *    seals it, see graphql/sealedCursor.ts).
 *
 * Pure: no I/O of its own, no clock, no module state. Everything a feed does
 * differently is a parameter — which way it walks and from where (`start`,
 * `readPage`, `positionAfter`), what the viewer may read (`isVisible`), and how
 * the work is charged (`onRowsExamined`).
 */

/**
 * Largest page a caller may ask any visibility-filtered feed for. The one
 * declaration of the clamp: the services apply it, the resolvers do not
 * re-declare it.
 */
export const MAX_FEED_PAGE_SIZE = 100;

/**
 * Rows per internal read. The page-size clamp, so a single read can always
 * fill the largest page a caller may ask for.
 */
export const FEED_SCAN_PAGE_SIZE = MAX_FEED_PAGE_SIZE;

/** Rows one request may examine across all its reads. */
export const FEED_MAX_ROWS_EXAMINED = 400;

/** Clamps a caller-supplied page size to `[1, MAX_FEED_PAGE_SIZE]`. */
export function clampFeedLimit(
  limit: number | null | undefined,
  defaultLimit: number,
): number {
  return Math.min(Math.max(limit ?? defaultLimit, 1), MAX_FEED_PAGE_SIZE);
}

export interface FeedPage<Row> {
  rows: readonly Row[];
  /** Whether the underlying, *unfiltered* feed continues past `rows`. */
  hasMore: boolean;
}

export interface VisibleFeedScanOptions<Row, Position> {
  /** Where the first read starts. */
  start: Position;
  /**
   * One unfiltered read of up to `pageSize` rows from `position`, in the
   * feed's own order. `readIndex` is 0 for the first read — the reconnect
   * catch-up backs off only that one.
   */
  readPage(
    position: Position,
    pageSize: number,
    readIndex: number,
  ): Promise<FeedPage<Row>>;
  /**
   * Whether the viewer may read `row`. A page's rows are judged together
   * (`Promise.all`), so an async predicate must be safe to run concurrently.
   */
  isVisible(row: Row): boolean | Promise<boolean>;
  /**
   * The position that resumes strictly after `lastRow`, the final row of a
   * read — visible or not, so every read moves past everything examined.
   * `null` means the row carries no position to resume from, and ends the
   * scan. Must be pure.
   */
  positionAfter(lastRow: Row): Position | null;
  /** Rows the caller wants. Must be at least 1 — clamp before calling. */
  limit: number;
  pageSize?: number;
  maxRowsExamined?: number;
  /**
   * Told how many rows each read examined, before they are filtered, so the
   * caller can charge an execution budget for refused rows too. May throw to
   * abort the scan.
   */
  onRowsExamined?(rows: number): void;
}

export interface VisibleFeedResume<Row> {
  row: Row;
  /**
   * "lastReturned": the final row of `rows`; its position is safe to hand out.
   * "lastExamined": the last row read by a scan that ran out of budget; it may
   * be hidden, so its position must not leave the server readable.
   */
  kind: "lastReturned" | "lastExamined";
}

export interface VisibleFeedScan<Row> {
  /** At most `limit` visible rows, in read order. */
  rows: Row[];
  hasMore: boolean;
  /** Null exactly when there is nothing further to page to. */
  resume: VisibleFeedResume<Row> | null;
}

/**
 * A next-page cursor as an application service hands it to its transport:
 * the plain encoded position, and whether it names a row the viewer may not
 * know about and so has to be sealed before it leaves the server.
 */
export interface FeedResumeCursor {
  cursor: string;
  mustSeal: boolean;
}

export async function scanVisiblePage<Row, Position>(
  options: VisibleFeedScanOptions<Row, Position>,
): Promise<VisibleFeedScan<Row>> {
  const {
    readPage,
    isVisible,
    positionAfter,
    limit,
    pageSize = FEED_SCAN_PAGE_SIZE,
    maxRowsExamined = FEED_MAX_ROWS_EXAMINED,
    onRowsExamined,
  } = options;

  const visible: Row[] = [];
  let position = options.start;
  // Whether rows remain *beyond the point this scan stopped reading*.
  let moreRowsRemain = false;
  let lastExamined: Row | undefined;
  let examined = 0;

  for (let readIndex = 0; examined < maxRowsExamined; readIndex++) {
    const page = await readPage(position, pageSize, readIndex);

    // Charged for every row examined, not just the ones returned: the refused
    // rows cost the same reads and checks.
    onRowsExamined?.(page.rows.length);
    examined += page.rows.length;

    const verdicts = await Promise.all(page.rows.map((row) => isVisible(row)));
    page.rows.forEach((row, index) => {
      if (verdicts[index]) {
        visible.push(row);
      }
    });

    moreRowsRemain = page.hasMore;

    const last = page.rows.length > 0 ? page.rows[page.rows.length - 1] : null;
    if (last !== null) {
      lastExamined = last;
    }

    // An empty read cannot coexist with `hasMore` in the Prisma repositories
    // (they over-fetch by one), but stopping on it keeps the scan total for
    // any other implementation.
    if (!page.hasMore || visible.length >= limit || last === null) {
      break;
    }

    const next = positionAfter(last);
    if (next === null) {
      break;
    }
    position = next;
  }

  // A read can overshoot when its tail is visible; the surplus is dropped
  // rather than returned, and reported as `hasMore` instead.
  const rows = visible.slice(0, limit);
  const filled = visible.length >= limit;
  const hasMore = visible.length > limit || moreRowsRemain;

  let resume: VisibleFeedResume<Row> | null = null;
  if (hasMore) {
    if (filled) {
      resume = { row: rows[rows.length - 1], kind: "lastReturned" };
    } else if (lastExamined !== undefined) {
      resume = { row: lastExamined, kind: "lastExamined" };
    }
  }

  return { rows, hasMore, resume };
}
