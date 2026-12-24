import { beforeEach, describe, expect, it, vi } from "vitest";
import { renderHook, waitFor } from "@testing-library/react";
import { useQuery } from "urql";
import { MarkersDocument } from "../gql/graphql";
import { useAllMarkers } from "./useAllMarkers";
import { LIST_PAGE_SIZE } from "./useAllPages";

vi.mock("urql", async (importOriginal) => {
  const actual = await importOriginal<typeof import("urql")>();
  return { ...actual, useQuery: vi.fn() };
});

function makeRows(from: number, count: number) {
  return Array.from({ length: count }, (_, i) => ({
    id: `m-${String(from + i).padStart(5, "0")}`,
  }));
}

describe("useAllMarkers", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("pages past the 500th pin and keeps the map on every page", async () => {
    const total = 1001;
    const seen: Array<{ after: string | null; mapId: unknown }> = [];
    const pages = new Map<string | null, ReturnType<typeof makeRows>>();
    vi.mocked(useQuery).mockImplementation(((args: {
      query: unknown;
      variables: { after?: string | null; mapId?: string };
      pause?: boolean;
    }) => {
      expect(args.query).toBe(MarkersDocument);
      const after = args.variables.after ?? null;
      if (args.pause) {
        return [{ fetching: false, stale: false }, vi.fn()];
      }
      const start = after === null ? 0 : Number(after.slice(2)) + 1;
      if (!pages.has(after)) {
        pages.set(
          after,
          makeRows(start, Math.min(LIST_PAGE_SIZE, total - start)),
        );
        seen.push({ after, mapId: args.variables.mapId });
      }
      return [
        {
          data: { markers: pages.get(after) },
          fetching: false,
          stale: false,
          operation: {
            variables: { after: args.variables.after ?? undefined },
          },
        },
        vi.fn(),
      ];
    }) as never);

    const { result } = renderHook(() =>
      useAllMarkers({ campaignId: "c", mapId: "map-1" }),
    );

    await waitFor(() =>
      expect(result.current[0].data?.markers).toHaveLength(total),
    );
    expect(seen).toEqual([
      { after: null, mapId: "map-1" },
      { after: "m-00499", mapId: "map-1" },
      { after: "m-00999", mapId: "map-1" },
    ]);
  });
});
