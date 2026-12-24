import { beforeEach, describe, expect, it, vi } from "vitest";
import { renderHook, waitFor } from "@testing-library/react";
import { useQuery } from "urql";
import { EntityRelationshipsDocument } from "../gql/graphql";
import { useAllEntityRelationships } from "./useAllRelationships";
import { LIST_PAGE_SIZE } from "./useAllPages";

vi.mock("urql", async (importOriginal) => {
  const actual = await importOriginal<typeof import("urql")>();
  return { ...actual, useQuery: vi.fn() };
});

function makeRows(from: number, count: number) {
  return Array.from({ length: count }, (_, i) => ({
    id: `r-${String(from + i).padStart(5, "0")}`,
  }));
}

describe("useAllEntityRelationships", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("pages past the 500th relationship and keeps the entity scope on every page", async () => {
    const total = 700;
    const seen: Array<{ after: string | null; entityId: unknown }> = [];
    const pages = new Map<string | null, ReturnType<typeof makeRows>>();
    vi.mocked(useQuery).mockImplementation(((args: {
      query: unknown;
      variables: { after?: string | null; entityId?: string };
      pause?: boolean;
    }) => {
      expect(args.query).toBe(EntityRelationshipsDocument);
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
        seen.push({ after, entityId: args.variables.entityId });
      }
      return [
        {
          data: { relationships: pages.get(after) },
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
      useAllEntityRelationships({ campaignId: "c", entityId: "entity-1" }),
    );

    await waitFor(() =>
      expect(result.current[0].data?.relationships).toHaveLength(total),
    );
    expect(seen).toEqual([
      { after: null, entityId: "entity-1" },
      { after: "r-00499", entityId: "entity-1" },
    ]);
  });
});
