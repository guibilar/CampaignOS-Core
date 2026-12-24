import { beforeEach, describe, expect, it, vi } from "vitest";
import { renderHook, waitFor } from "@testing-library/react";
import { useQuery } from "urql";
import { NoteDocument } from "../gql/graphql";
import { useAllNote } from "./useAllNote";
import { LIST_PAGE_SIZE } from "./useAllPages";

vi.mock("urql", async (importOriginal) => {
  const actual = await importOriginal<typeof import("urql")>();
  return { ...actual, useQuery: vi.fn() };
});

function rows(prefix: string, from: number, count: number) {
  return Array.from({ length: count }, (_, i) => ({
    id: `${prefix}-${String(from + i).padStart(5, "0")}`,
    title: "t",
  }));
}

/**
 * A fake server for one note with `children` children and `backlinks`
 * backlinks, each paged on its own cursor variable like the real query.
 */
function serveNote(children: number, backlinks: number) {
  const requested: Array<{ afterChildren: unknown; afterBacklinks: unknown }> =
    [];
  vi.mocked(useQuery).mockImplementation(((args: {
    query: unknown;
    variables: {
      afterChildren?: string | null;
      afterBacklinks?: string | null;
    };
    pause?: boolean;
  }) => {
    expect(args.query).toBe(NoteDocument);
    if (args.pause) {
      return [{ fetching: false, stale: false }, vi.fn()];
    }
    const { afterChildren = null, afterBacklinks = null } = args.variables;
    const page = (prefix: string, total: number, after: string | null) => {
      const start = after === null ? 0 : Number(after.split("-")[1]) + 1;
      return rows(prefix, start, Math.min(LIST_PAGE_SIZE, total - start));
    };
    requested.push({ afterChildren, afterBacklinks });
    return [
      {
        data: {
          note: {
            id: "note-1",
            title: "Note",
            children: page("c", children, afterChildren),
            backlinks: page("b", backlinks, afterBacklinks),
          },
        },
        fetching: false,
        stale: false,
        operation: { variables: args.variables },
      },
      vi.fn(),
    ];
  }) as never);
  return requested;
}

describe("useAllNote", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("pages children and backlinks independently past 500", async () => {
    serveNote(700, 1100);

    const { result } = renderHook(() => useAllNote({ noteId: "note-1" }));

    await waitFor(() => {
      expect(result.current[0].data?.note?.children).toHaveLength(700);
      expect(result.current[0].data?.note?.backlinks).toHaveLength(1100);
    });
    const note = result.current[0].data!.note!;
    expect(new Set(note.children.map((c) => c.id)).size).toBe(700);
    expect(new Set(note.backlinks.map((b) => b.id)).size).toBe(1100);
    expect(note.title).toBe("Note");
  });

  it("makes no extra request when both lists fit on one page", async () => {
    const requested = serveNote(3, 2);

    const { result } = renderHook(() => useAllNote({ noteId: "note-1" }));

    await waitFor(() =>
      expect(result.current[0].data?.note?.children).toHaveLength(3),
    );
    expect(result.current[0].data?.note?.backlinks).toHaveLength(2);
    expect(
      requested.every(
        (r) => r.afterChildren === null && r.afterBacklinks === null,
      ),
    ).toBe(true);
  });
});
