import { beforeEach, describe, expect, it, vi } from "vitest";
import { renderHook, waitFor } from "@testing-library/react";
import { useQuery } from "urql";
import { EntitiesDocument } from "../gql/graphql";
import { useAllEntities } from "./useAllEntities";
import { LIST_PAGE_SIZE } from "./useAllPages";

vi.mock("urql", async (importOriginal) => {
  const actual = await importOriginal<typeof import("urql")>();
  return { ...actual, useQuery: vi.fn() };
});

function makeEntities(from: number, count: number) {
  return Array.from({ length: count }, (_, i) => ({
    id: `e-${String(from + i).padStart(5, "0")}`,
    // Distinct from the id, so a test can tell which one the next page used.
    pageCursor: `2026-01-01T00:00:00.000Z|e-${String(from + i).padStart(5, "0")}`,
  }));
}

/** A fake server holding `total` entities, paged like the real one. */
function serveEntities(total: number) {
  const requestedCursors: Array<string | null> = [];
  const pages = new Map<string | null, ReturnType<typeof makeEntities>>();
  vi.mocked(useQuery).mockImplementation(((args: {
    query: unknown;
    variables: { after?: string | null };
    pause?: boolean;
  }) => {
    expect(args.query).toBe(EntitiesDocument);
    const after = args.variables.after ?? null;
    if (args.pause) {
      return [{ fetching: false, stale: false }, vi.fn()];
    }
    // A bare-id cursor would fail on the real server once that entity is
    // hidden mid-walk, so this one only understands pageCursor.
    if (after !== null && !after.includes("|")) {
      throw new Error(`bare-id cursor ${after}`);
    }
    const start =
      after === null ? 0 : Number(after.slice(after.lastIndexOf("-") + 1)) + 1;
    if (!pages.has(after)) {
      pages.set(
        after,
        makeEntities(start, Math.min(LIST_PAGE_SIZE, total - start)),
      );
      requestedCursors.push(after);
    }
    return [
      {
        data: { entities: pages.get(after) },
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

describe("useAllEntities", () => {
  it("pages past the 500th entity instead of stopping there", async () => {
    const total = 1100;
    const cursors = serveEntities(total);

    const { result } = renderHook(() => useAllEntities({ campaignId: "c" }));

    await waitFor(() =>
      expect(result.current[0].data?.entities).toHaveLength(total),
    );
    const ids = result.current[0].data!.entities.map((e) => e.id);
    expect(new Set(ids).size).toBe(total);
    expect(cursors).toEqual([
      null,
      "2026-01-01T00:00:00.000Z|e-00499",
      "2026-01-01T00:00:00.000Z|e-00999",
    ]);
  });

  it("returns a short first page as the query's own data", async () => {
    const cursors = serveEntities(3);

    const { result } = renderHook(() => useAllEntities({ campaignId: "c" }));

    await waitFor(() =>
      expect(result.current[0].data?.entities).toHaveLength(3),
    );
    expect(cursors).toEqual([null]);
  });
});
