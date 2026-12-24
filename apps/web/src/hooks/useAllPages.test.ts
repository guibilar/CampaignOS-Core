import { renderHook } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { useQuery } from "urql";

import { LIST_PAGE_SIZE, useAllPages } from "./useAllPages";

vi.mock("urql", async (importOriginal) => {
  const actual = await importOriginal<typeof import("urql")>();
  return { ...actual, useQuery: vi.fn() };
});

interface Row {
  id: string;
  name: string;
}
interface Data {
  rows: Row[];
}

// A fake server: page one is whatever result object the test last "fetched",
// later pages are read live, as a network-only request would be.
let server: Row[] = [];
// When set, later-page requests report themselves in flight with no data, the
// way a network-only re-read looks before it lands.
let tailPending = false;
// Per-cursor override for a later page: in flight, or failed.
let tailOverride: ((after: string) => unknown) | null = null;
let headResult: { data: Data; fetching: boolean; stale: boolean };

function fetchHead() {
  headResult = {
    data: { rows: server.slice(0, LIST_PAGE_SIZE) },
    fetching: false,
    stale: false,
  };
}

vi.mocked(useQuery).mockImplementation(((args: {
  pause?: boolean;
  variables: { after?: string | null };
}) => {
  if (args.pause) {
    return [{ data: undefined, fetching: false, stale: false }, vi.fn()];
  }
  const after = args.variables.after;
  if (after === undefined) {
    return [headResult, vi.fn()];
  }
  const overridden = tailOverride?.(after as string);
  if (overridden) {
    return [overridden, vi.fn()];
  }
  if (tailPending) {
    return [{ data: undefined, fetching: true, stale: false }, vi.fn()];
  }
  const start = server.findIndex((row) => row.id === after) + 1;
  return [
    {
      data: { rows: server.slice(start, start + LIST_PAGE_SIZE) },
      fetching: false,
      stale: false,
      operation: { variables: args.variables },
    },
    vi.fn(),
  ];
}) as never);

const document = {} as never;
const select = (data: Data) => data.rows;
const combine = (rows: Row[]): Data => ({ rows });

function renderAll() {
  return renderHook(() =>
    useAllPages<Data, Row, { campaignId: string; after?: string | null }>({
      document,
      variables: { campaignId: "camp-1" },
      select,
      combine,
    }),
  );
}

describe("useAllPages", () => {
  it("pages past the first 500 rows", () => {
    server = Array.from({ length: 700 }, (_, i) => ({
      id: `r${String(i).padStart(4, "0")}`,
      name: `row ${i}`,
    }));
    fetchHead();

    const { result } = renderAll();

    expect(result.current[0].data?.rows).toHaveLength(700);
  });

  // urql re-reads page one by itself after a mutation returning this type.
  // A change past row 500 leaves page one's length and edge ids as they
  // were, and the later pages are paused once loaded, so they used to stay
  // stale until a reload.
  it("re-reads the later pages whenever a new first page arrives", () => {
    server = Array.from({ length: 700 }, (_, i) => ({
      id: `r${String(i).padStart(4, "0")}`,
      name: `row ${i}`,
    }));
    fetchHead();
    const { result, rerender } = renderAll();

    server = server.map((row, i) =>
      i === 600 ? { ...row, name: "renamed" } : row,
    );
    server.push({ id: "r9999", name: "created" });
    // How urql reports the automatic re-read: stale while in flight, then
    // the fresh page.
    headResult = { ...headResult, stale: true };
    rerender();
    fetchHead();
    rerender();

    const rows = result.current[0].data?.rows ?? [];
    expect(rows).toHaveLength(701);
    expect(rows[600].name).toBe("renamed");
    expect(rows[700].name).toBe("created");
  });

  // A campaign-wide ping re-reads page one; the later pages used to be cleared
  // until they were fetched again, so every row past 500 blinked out (and a
  // graph lost the positions it had been dragged to) on every ping.
  it("keeps the previous later pages on screen while they re-read", () => {
    tailPending = false;
    server = Array.from({ length: 700 }, (_, i) => ({
      id: `r${String(i).padStart(4, "0")}`,
      name: `row ${i}`,
    }));
    fetchHead();
    const { result, rerender } = renderAll();
    expect(result.current[0].data?.rows).toHaveLength(700);

    tailPending = true;
    headResult = { ...headResult, stale: true };
    rerender();
    fetchHead();
    rerender();

    expect(result.current[0].data?.rows).toHaveLength(700);
    expect(result.current[0].fetching).toBe(true);

    server = server.map((row, i) =>
      i === 650 ? { ...row, name: "renamed" } : row,
    );
    tailPending = false;
    rerender();

    const rows = result.current[0].data?.rows ?? [];
    expect(rows).toHaveLength(700);
    expect(rows[650].name).toBe("renamed");
  });

  it("drops the stale later pages once page one says the list ends there", () => {
    tailPending = false;
    server = Array.from({ length: 700 }, (_, i) => ({
      id: `r${String(i).padStart(4, "0")}`,
      name: `row ${i}`,
    }));
    fetchHead();
    const { result, rerender } = renderAll();

    tailPending = true;
    server = server.slice(0, 300);
    headResult = { ...headResult, stale: true };
    rerender();
    fetchHead();
    rerender();

    expect(result.current[0].data?.rows).toHaveLength(300);
    tailPending = false;
  });

  it("doesn't list a row twice when it moved up onto page one", () => {
    tailPending = false;
    server = Array.from({ length: 700 }, (_, i) => ({
      id: `r${String(i).padStart(4, "0")}`,
      name: `row ${i}`,
    }));
    fetchHead();
    const { result, rerender } = renderAll();

    tailPending = true;
    // Row 0 deleted: row 500 is now the last row of page one.
    server = server.slice(1);
    headResult = { ...headResult, stale: true };
    rerender();
    fetchHead();
    rerender();

    const ids = (result.current[0].data?.rows ?? []).map((row) => row.id);
    expect(new Set(ids).size).toBe(ids.length);
    tailPending = false;
  });

  // The first load grows page by page: page two is usable while page three is
  // still in flight. A stand-in "previous tail" of nothing used to hide it.
  it("shows each later page of a first load as it arrives", () => {
    tailPending = false;
    server = Array.from({ length: 1200 }, (_, i) => ({
      id: `r${String(i).padStart(4, "0")}`,
      name: `row ${i}`,
    }));
    const pageThreeCursor = server[999].id;
    tailOverride = (after) =>
      after === pageThreeCursor
        ? { data: undefined, fetching: true, stale: false }
        : undefined;
    fetchHead();

    const { result } = renderAll();

    expect(result.current[0].data?.rows).toHaveLength(1000);
    expect(result.current[0].fetching).toBe(true);
    tailOverride = null;
  });

  it("drops the previous later pages when re-reading them fails", () => {
    tailPending = false;
    server = Array.from({ length: 700 }, (_, i) => ({
      id: `r${String(i).padStart(4, "0")}`,
      name: `row ${i}`,
    }));
    fetchHead();
    const { result, rerender } = renderAll();
    expect(result.current[0].data?.rows).toHaveLength(700);

    const error = { message: "boom" };
    tailOverride = () => ({
      data: undefined,
      fetching: false,
      stale: false,
      error,
    });
    headResult = { ...headResult, stale: true };
    rerender();
    fetchHead();
    rerender();

    expect(result.current[0].data?.rows).toHaveLength(LIST_PAGE_SIZE);
    expect(result.current[0].error).toBe(error);
    expect(result.current[0].fetching).toBe(false);
    tailOverride = null;
  });

  // 600 rows, then the last 100 are deleted: page one is still full, so the
  // next generation reads a later page and gets nothing back. That empty tail
  // is a complete answer; it used to be skipped as a stand-in, so the next
  // re-read showed the 100 deleted rows again while it was in flight.
  it("lets a completed empty tail replace the previous one", () => {
    tailPending = false;
    server = Array.from({ length: 600 }, (_, i) => ({
      id: `r${String(i).padStart(4, "0")}`,
      name: `row ${i}`,
    }));
    fetchHead();
    const { result, rerender } = renderAll();
    expect(result.current[0].data?.rows).toHaveLength(600);

    server = server.slice(0, LIST_PAGE_SIZE);
    headResult = { ...headResult, stale: true };
    rerender();
    fetchHead();
    rerender();
    expect(result.current[0].data?.rows).toHaveLength(LIST_PAGE_SIZE);
    expect(result.current[0].fetching).toBe(false);

    // A later re-read, still in flight past page one.
    tailPending = true;
    headResult = { ...headResult, stale: true };
    rerender();
    fetchHead();
    rerender();

    expect(result.current[0].data?.rows).toHaveLength(LIST_PAGE_SIZE);
    tailPending = false;
  });
});
