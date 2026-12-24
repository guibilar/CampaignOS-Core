import { describe, expect, it, vi } from "vitest";
import {
  clampFeedLimit,
  FEED_MAX_ROWS_EXAMINED,
  FEED_SCAN_PAGE_SIZE,
  MAX_FEED_PAGE_SIZE,
  scanVisiblePage,
  type FeedPage,
} from "./visibleFeedScan";

interface Row {
  id: number;
  hidden: boolean;
}

const shown = (id: number): Row => ({ id, hidden: false });
const hidden = (id: number): Row => ({ id, hidden: true });

/**
 * An in-memory feed read the way the Prisma repositories read theirs: rows
 * strictly after the position (an index into `feed`, -1 for "the start"), up
 * to `pageSize`, with `hasMore` describing the *unfiltered* feed.
 */
function feedOf(feed: Row[]) {
  const readPage = vi.fn(
    async (position: number, pageSize: number): Promise<FeedPage<Row>> => {
      const rows = feed.slice(position + 1, position + 1 + pageSize);
      return { rows, hasMore: position + 1 + pageSize < feed.length };
    },
  );
  const positionAfter = (row: Row): number | null => feed.indexOf(row);
  return { readPage, positionAfter };
}

function scan(
  feed: Row[],
  limit: number,
  overrides: { pageSize?: number; maxRowsExamined?: number } = {},
) {
  const { readPage, positionAfter } = feedOf(feed);
  const onRowsExamined = vi.fn();
  const result = scanVisiblePage<Row, number>({
    start: -1,
    readPage,
    positionAfter,
    isVisible: (row) => !row.hidden,
    limit,
    pageSize: overrides.pageSize ?? 4,
    maxRowsExamined: overrides.maxRowsExamined ?? 12,
    onRowsExamined,
  });
  return { result, readPage, onRowsExamined };
}

describe("scanVisiblePage", () => {
  it("returns an empty, finished page for an empty feed", async () => {
    const { result, readPage } = scan([], 3);

    await expect(result).resolves.toEqual({
      rows: [],
      hasMore: false,
      resume: null,
    });
    expect(readPage).toHaveBeenCalledTimes(1);
  });

  it("returns a short page with no more when every row is visible and the feed ends", async () => {
    const feed = [shown(1), shown(2)];
    const { result, readPage } = scan(feed, 3);

    await expect(result).resolves.toEqual({
      rows: feed,
      hasMore: false,
      resume: null,
    });
    expect(readPage).toHaveBeenCalledTimes(1);
  });

  it("fills from one read when every row is visible, resuming from the last row returned", async () => {
    const feed = [1, 2, 3, 4, 5, 6].map(shown);
    const { result, readPage } = scan(feed, 3);

    // The read overshot (4 visible for a limit of 3): the surplus is dropped
    // and reported as hasMore.
    await expect(result).resolves.toEqual({
      rows: feed.slice(0, 3),
      hasMore: true,
      resume: { row: feed[2], kind: "lastReturned" },
    });
    expect(readPage).toHaveBeenCalledTimes(1);
  });

  it("filters hidden rows out and refills until the filtered page is full", async () => {
    const feed = [
      shown(1),
      hidden(2),
      hidden(3),
      hidden(4),
      hidden(5),
      shown(6),
      shown(7),
      hidden(8),
      shown(9),
    ];
    const { result, readPage } = scan(feed, 3);

    const page = await result;

    expect(page.rows.map((row) => row.id)).toEqual([1, 6, 7]);
    expect(page.hasMore).toBe(true);
    expect(page.resume).toEqual({ row: feed[6], kind: "lastReturned" });
    // Each read resumes after the last row *examined*, hidden or not.
    expect(readPage.mock.calls.map(([position]) => position)).toEqual([-1, 3]);
    // The first read is index 0; later reads count up.
    expect(readPage.mock.calls.map((call: unknown[]) => call[2])).toEqual([
      0, 1,
    ]);
  });

  it("reads past a page of only hidden rows", async () => {
    const feed = [hidden(1), hidden(2), hidden(3), hidden(4), shown(5)];
    const { result, readPage } = scan(feed, 2);

    await expect(result).resolves.toEqual({
      rows: [feed[4]],
      hasMore: false,
      resume: null,
    });
    expect(readPage).toHaveBeenCalledTimes(2);
  });

  it("reports no more when only hidden rows were left over", async () => {
    // The unfiltered first read is full and has more behind it, but what is
    // behind it is nothing the viewer may read.
    const feed = [shown(1), shown(2), hidden(3), hidden(4), hidden(5)];
    const { result } = scan(feed, 3);

    await expect(result).resolves.toEqual({
      rows: feed.slice(0, 2),
      hasMore: false,
      resume: null,
    });
  });

  it("stops at the row budget, and resumes from the last row examined", async () => {
    const feed = Array.from({ length: 30 }, (_, index) => hidden(index));
    const { result, readPage, onRowsExamined } = scan(feed, 2);

    await expect(result).resolves.toEqual({
      rows: [],
      // The single case where a short page still has more.
      hasMore: true,
      // Not the last visible row (there is none, and resuming from one would
      // re-read this run forever) — and flagged so the caller seals it.
      resume: { row: feed[11], kind: "lastExamined" },
    });
    expect(readPage).toHaveBeenCalledTimes(3);
    expect(onRowsExamined.mock.calls).toEqual([[4], [4], [4]]);
  });

  it("spends the same budget whatever limit the caller asks for", async () => {
    const feed = Array.from({ length: 30 }, (_, index) => hidden(index));

    const one = scan(feed, 1);
    const many = scan(feed, 100);
    await one.result;
    await many.result;

    expect(one.readPage.mock.calls).toEqual(many.readPage.mock.calls);
    expect(
      one.readPage.mock.calls.every(([, pageSize]) => pageSize === 4),
    ).toBe(true);
  });

  it("charges every row examined, before it is filtered", async () => {
    const feed = [hidden(1), hidden(2), hidden(3), hidden(4), shown(5)];
    const { result, onRowsExamined } = scan(feed, 1);

    await result;

    expect(onRowsExamined.mock.calls).toEqual([[4], [1]]);
  });

  it("aborts when the charge throws, before judging the rows", async () => {
    const { readPage, positionAfter } = feedOf([shown(1)]);
    const isVisible = vi.fn(() => true);

    await expect(
      scanVisiblePage<Row, number>({
        start: -1,
        readPage,
        positionAfter,
        isVisible,
        limit: 1,
        onRowsExamined: () => {
          throw new Error("over budget");
        },
      }),
    ).rejects.toThrow("over budget");
    expect(isVisible).not.toHaveBeenCalled();
  });

  describe("at the exact-limit boundary", () => {
    it("has no more when the feed ends exactly at the limit", async () => {
      const feed = [shown(1), shown(2), shown(3)];
      const { result } = scan(feed, 3);

      await expect(result).resolves.toEqual({
        rows: feed,
        hasMore: false,
        resume: null,
      });
    });

    it("has more when the read that filled the page says rows remain", async () => {
      // Exactly `limit` visible in a full read, more rows behind it: the scan
      // has not looked at them, so it cannot say they are hidden.
      const feed = [shown(1), shown(2), shown(3), shown(4), shown(5)];
      const { result, readPage } = scan(feed, 4);

      await expect(result).resolves.toEqual({
        rows: feed.slice(0, 4),
        hasMore: true,
        resume: { row: feed[3], kind: "lastReturned" },
      });
      // Filled: no second read.
      expect(readPage).toHaveBeenCalledTimes(1);
    });

    it("has more when the page is one visible row over the limit", async () => {
      const feed = [shown(1), shown(2), shown(3), shown(4)];
      const { result } = scan(feed, 3);

      await expect(result).resolves.toEqual({
        rows: feed.slice(0, 3),
        hasMore: true,
        resume: { row: feed[2], kind: "lastReturned" },
      });
    });
  });

  // The anti-oracle property: what the viewer is told must not depend on
  // hidden rows they did not get.
  describe("does not let hasMore or the resume position count hidden rows", () => {
    it("answers a short page identically with and without hidden rows after the last visible one", async () => {
      const visibleOnly = [shown(1), shown(2)];
      const withHiddenTail = [
        ...visibleOnly,
        ...Array.from({ length: 6 }, (_, index) => hidden(100 + index)),
      ];

      const bare = await scan(visibleOnly, 5).result;
      const tailed = await scan(withHiddenTail, 5).result;

      expect(tailed).toEqual(bare);
      expect(tailed).toEqual({
        rows: visibleOnly,
        hasMore: false,
        resume: null,
      });
    });

    it("answers identically with and without hidden rows interleaved", async () => {
      const a = shown(1);
      const b = shown(2);
      const c = shown(3);

      const bare = await scan([a, b, c], 2).result;
      const interleaved = await scan(
        [hidden(10), a, hidden(11), hidden(12), b, hidden(13), c],
        2,
      ).result;

      expect(interleaved).toEqual(bare);
      expect(interleaved.resume).toEqual({ row: b, kind: "lastReturned" });
    });

    it("never resumes a filled page from a hidden row read past the last one returned", async () => {
      const feed = [shown(1), shown(2), hidden(3), hidden(4), shown(5)];
      const { result } = scan(feed, 2);

      const page = await result;

      expect(page.resume).toEqual({ row: feed[1], kind: "lastReturned" });
    });

    it("does not let the number of empty pages at limit 1 track the hidden count", async () => {
      // Pages a feed of `hiddenCount` hidden rows followed by one visible row
      // the way a client would, and counts the empty pages on the way.
      async function emptyPagesBeforeTheVisibleRow(hiddenCount: number) {
        const feed = [
          ...Array.from({ length: hiddenCount }, (_, index) => hidden(index)),
          shown(999),
        ];
        const { readPage, positionAfter } = feedOf(feed);
        let start = -1;
        for (let empty = 0; ; empty++) {
          const page = await scanVisiblePage<Row, number>({
            start,
            readPage,
            positionAfter,
            isVisible: (row) => !row.hidden,
            limit: 1,
            pageSize: 4,
            maxRowsExamined: 12,
          });
          if (page.rows.length > 0 || !page.resume) {
            return empty;
          }
          start = feed.indexOf(page.resume.row);
        }
      }

      // Anything short of a whole budget of hidden rows is invisible...
      await expect(emptyPagesBeforeTheVisibleRow(0)).resolves.toBe(0);
      await expect(emptyPagesBeforeTheVisibleRow(1)).resolves.toBe(0);
      await expect(emptyPagesBeforeTheVisibleRow(11)).resolves.toBe(0);
      // ...and past that the count moves only in whole budgets.
      await expect(emptyPagesBeforeTheVisibleRow(12)).resolves.toBe(1);
      await expect(emptyPagesBeforeTheVisibleRow(23)).resolves.toBe(1);
    });
  });

  it("ends the scan when a row carries no position to resume from", async () => {
    const feed = [hidden(1), hidden(2), hidden(3), hidden(4), shown(5)];
    const { readPage } = feedOf(feed);

    const page = await scanVisiblePage<Row, number>({
      start: -1,
      readPage,
      positionAfter: () => null,
      isVisible: (row) => !row.hidden,
      limit: 1,
      pageSize: 4,
      maxRowsExamined: 12,
    });

    expect(readPage).toHaveBeenCalledTimes(1);
    expect(page).toEqual({
      rows: [],
      hasMore: true,
      resume: { row: feed[3], kind: "lastExamined" },
    });
  });

  it("stops on an empty read even if it claims more, with nowhere to resume", async () => {
    const readPage = vi.fn(async () => ({ rows: [] as Row[], hasMore: true }));

    const page = await scanVisiblePage<Row, number>({
      start: -1,
      readPage,
      positionAfter: () => 0,
      isVisible: () => true,
      limit: 1,
    });

    expect(readPage).toHaveBeenCalledTimes(1);
    expect(page).toEqual({ rows: [], hasMore: true, resume: null });
  });

  it("judges an async predicate, keeping read order", async () => {
    const feed = [shown(1), hidden(2), shown(3)];
    const { readPage, positionAfter } = feedOf(feed);

    const page = await scanVisiblePage<Row, number>({
      start: -1,
      readPage,
      positionAfter,
      isVisible: async (row) => {
        // Later rows settle first.
        await new Promise((resolve) => setTimeout(resolve, 5 - row.id));
        return !row.hidden;
      },
      limit: 5,
    });

    expect(page.rows.map((row) => row.id)).toEqual([1, 3]);
  });

  it("defaults to the shared page size and row budget", async () => {
    const readPage = vi.fn(async () => ({
      rows: Array.from({ length: FEED_SCAN_PAGE_SIZE }, (_, index) =>
        hidden(index),
      ),
      hasMore: true,
    }));

    await scanVisiblePage<Row, number>({
      start: -1,
      readPage,
      positionAfter: () => 0,
      isVisible: (row) => !row.hidden,
      limit: 1,
    });

    expect(readPage).toHaveBeenCalledTimes(
      FEED_MAX_ROWS_EXAMINED / FEED_SCAN_PAGE_SIZE,
    );
    expect(readPage).toHaveBeenCalledWith(-1, FEED_SCAN_PAGE_SIZE, 0);
  });
});

describe("clampFeedLimit", () => {
  it.each([
    [undefined, 30],
    [null, 30],
    [0, 1],
    [-5, 1],
    [7, 7],
    [MAX_FEED_PAGE_SIZE, MAX_FEED_PAGE_SIZE],
    [500, MAX_FEED_PAGE_SIZE],
  ])("clamps %s to %s", (requested, expected) => {
    expect(clampFeedLimit(requested, 30)).toBe(expected);
  });
});
