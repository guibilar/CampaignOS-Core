import { beforeEach, describe, expect, it, vi } from "vitest";
import { renderHook, waitFor } from "@testing-library/react";
import { useQuery } from "urql";
import { NOTES_PAGE_SIZE, useAllNotes } from "./useAllNotes";

vi.mock("urql", async (importOriginal) => {
  const actual = await importOriginal<typeof import("urql")>();
  return { ...actual, useQuery: vi.fn() };
});

function makeNotes(from: number, count: number) {
  return Array.from({ length: count }, (_, i) => ({
    id: `n-${String(from + i).padStart(5, "0")}`,
  }));
}

/**
 * A fake server holding `total` notes, paged like the real one: at most
 * NOTES_PAGE_SIZE per call, `after` = id of the last note already received.
 */
function serveNotes(total: number) {
  const requestedCursors: Array<string | null> = [];
  const pages = new Map<string | null, ReturnType<typeof makeNotes>>();
  vi.mocked(useQuery).mockImplementation(((args: {
    variables: { after?: string | null };
    pause?: boolean;
  }) => {
    const after = args.variables.after ?? null;
    if (args.pause) {
      return [{ fetching: false, stale: false }, vi.fn()];
    }
    const start = after === null ? 0 : Number(after.slice(2)) + 1;
    const page = makeNotes(start, Math.min(NOTES_PAGE_SIZE, total - start));
    if (!pages.has(after)) {
      pages.set(after, page);
      requestedCursors.push(after);
    }
    return [
      {
        data: { notes: pages.get(after) },
        fetching: false,
        stale: false,
        operation: { variables: { after: args.variables.after ?? undefined } },
      },
      vi.fn(),
    ];
  }) as never);
  return requestedCursors;
}

beforeEach(() => {
  vi.clearAllMocks();
});

describe("useAllNotes", () => {
  it("returns a single short page as-is and requests nothing more", async () => {
    const cursors = serveNotes(3);

    const { result } = renderHook(() => useAllNotes({ campaignId: "c" }));

    await waitFor(() => expect(result.current[0].data?.notes).toHaveLength(3));
    expect(result.current[0].fetching).toBe(false);
    expect(cursors).toEqual([null]);
  });

  it("pages past the 500th note instead of stopping there", async () => {
    const total = 1203;
    const cursors = serveNotes(total);

    const { result } = renderHook(() => useAllNotes({ campaignId: "c" }));

    await waitFor(() =>
      expect(result.current[0].data?.notes).toHaveLength(total),
    );
    const ids = result.current[0].data!.notes.map((n) => n.id);
    expect(new Set(ids).size).toBe(total);
    expect(ids[total - 1]).toBe("n-01202");
    expect(cursors).toEqual([null, "n-00499", "n-00999"]);
    await waitFor(() => expect(result.current[0].fetching).toBe(false));
  });

  it("asks for another page when the total is an exact multiple of the page size", async () => {
    const cursors = serveNotes(NOTES_PAGE_SIZE);

    const { result } = renderHook(() => useAllNotes({ campaignId: "c" }));

    await waitFor(() => expect(cursors).toHaveLength(2));
    expect(result.current[0].data?.notes).toHaveLength(NOTES_PAGE_SIZE);
  });
});
