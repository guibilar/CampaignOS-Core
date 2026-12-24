import { render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { useQuery } from "urql";

import { EntityWindowById } from "./EntityWindowById";
import { EntityDocument } from "../gql/graphql";

vi.mock("urql", async (importOriginal) => {
  const actual = await importOriginal<typeof import("urql")>();
  return { ...actual, useQuery: vi.fn() };
});

// The window itself is exercised by EntityWindow.test.tsx; what's under test
// here is only the fetch-by-id shell a window restored after a reload goes
// through, which had no coverage at all.
const mounts = vi.hoisted(() => ({ count: 0 }));

vi.mock("./EntityWindow", async () => {
  const { useEffect } = await import("react");
  return {
    EntityWindow: ({ entity }: { entity: { name: string } }) => {
      useEffect(() => {
        mounts.count += 1;
      }, []);
      return <div>Entity window for {entity.name}</div>;
    },
  };
});

function mockEntityQuery(state: {
  data?: unknown;
  fetching?: boolean;
  error?: unknown;
}) {
  vi.mocked(useQuery).mockImplementation(((args: { query: unknown }) => {
    if (args.query === EntityDocument) {
      return [
        {
          data: state.data,
          fetching: state.fetching ?? false,
          error: state.error,
          stale: false,
        },
        vi.fn(),
      ];
    }
    throw new Error("Unexpected query in test");
  }) as never);
}

beforeEach(() => {
  vi.clearAllMocks();
  mounts.count = 0;
});

describe("EntityWindowById", () => {
  it("renders the entity window once the entity has loaded", () => {
    mockEntityQuery({
      data: { entity: { id: "e-1", name: "Carlos Mendoza" } },
    });

    render(<EntityWindowById entityId="e-1" campaignId="camp-1" />);

    expect(
      screen.getByText("Entity window for Carlos Mendoza"),
    ).toBeInTheDocument();
  });

  it("shows a loading placeholder while fetching", () => {
    mockEntityQuery({ fetching: true });

    render(<EntityWindowById entityId="e-1" campaignId="camp-1" />);

    expect(screen.getByText("Loading entity…")).toBeInTheDocument();
  });

  // A save or a live ENTITY ping re-runs the query with `fetching: true` while
  // the previous data is still in hand. Swapping to the loading gate there
  // unmounted EntityWindow, which threw away its open tab and any draft.
  it("keeps the entity window mounted through a background refetch", () => {
    const data = { entity: { id: "e-1", name: "Carlos Mendoza" } };
    mockEntityQuery({ data });
    const { rerender } = render(
      <EntityWindowById entityId="e-1" campaignId="camp-1" />,
    );

    mockEntityQuery({ data, fetching: true });
    rerender(<EntityWindowById entityId="e-1" campaignId="camp-1" />);

    expect(
      screen.getByText("Entity window for Carlos Mendoza"),
    ).toBeInTheDocument();
    expect(screen.queryByText("Loading entity…")).not.toBeInTheDocument();
    expect(mounts.count).toBe(1);
  });

  it("surfaces the query's error message", () => {
    mockEntityQuery({
      error: { graphQLErrors: [{ message: "You cannot see this entity." }] },
    });

    render(<EntityWindowById entityId="e-1" campaignId="camp-1" />);

    expect(screen.getByText("You cannot see this entity.")).toBeInTheDocument();
  });

  it("explains a deleted entity rather than rendering an empty window", () => {
    mockEntityQuery({ data: { entity: null } });

    render(<EntityWindowById entityId="e-1" campaignId="camp-1" />);

    expect(
      screen.getByText("This entity is no longer available."),
    ).toBeInTheDocument();
  });

  // urql core answers a network/5xx failure with `data: undefined` and the
  // error set, replacing the previous data. Gating on that unmounted an
  // already-rendered EntityWindow — and any unsaved draft — for a blip.
  it("keeps the entity window mounted when a re-read fails", () => {
    mockEntityQuery({
      data: { entity: { id: "e-1", name: "Carlos Mendoza" } },
    });
    const { rerender } = render(
      <EntityWindowById entityId="e-1" campaignId="camp-1" />,
    );

    mockEntityQuery({
      data: undefined,
      error: { message: "[Network] Failed to fetch", graphQLErrors: [] },
    });
    rerender(<EntityWindowById entityId="e-1" campaignId="camp-1" />);

    expect(
      screen.getByText("Entity window for Carlos Mendoza"),
    ).toBeInTheDocument();
    expect(
      screen.queryByText("Unable to load this entity."),
    ).not.toBeInTheDocument();
    expect(mounts.count).toBe(1);
  });
});
