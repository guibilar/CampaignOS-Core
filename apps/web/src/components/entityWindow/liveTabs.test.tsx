import { render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { CombinedError, useQuery } from "urql";

import { LiveUpdatesContext } from "../../lib/LiveUpdatesContext";
import type {
  LiveChange,
  LiveUpdatesValue,
} from "../../lib/LiveUpdatesContext";
import { RollsTab } from "./RollsTab";
import { TimelineTab } from "./TimelineTab";
import type { EntitySummary } from "./types";

// The entity window re-reads only its active tab, and only on EVENT. These two
// tabs carry rows whose visibility moves with other resources — a session
// made PRIVATE takes its rolls and its link with it — so each watches those
// itself.

vi.mock("urql", async (importOriginal) => {
  const actual = await importOriginal<typeof import("urql")>();
  return { ...actual, useQuery: vi.fn() };
});

vi.mock("../../lib/CampaignContext", () => ({
  useCampaignContext: () => ({ campaignId: "camp-1", systemId: null }),
}));

vi.mock("../../hooks/useLatestDiceRoll", () => ({
  useLatestDiceRoll: () => null,
}));

vi.mock("../../hooks/useOpenEventWindow", () => ({
  useOpenEventWindow: () => vi.fn(),
}));

const entity: EntitySummary = {
  id: "ent-1",
  name: "Mayor Hale",
  type: "NPC",
  category: "CHARACTER",
  visibility: "PUBLIC",
  hiddenFromGraph: false,
};

function change(
  seq: number,
  resource: LiveChange["resource"],
  id: string | null = null,
): LiveChange {
  return { seq, resource, action: "UPDATED", id, actorUserId: "st" };
}

describe("entity window tabs that watch other resources", () => {
  let reexecute: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    reexecute = vi.fn();
    vi.mocked(useQuery).mockReturnValue([
      {
        data: {
          events: [],
          campaignDiceRolls: { rolls: [], hasMore: false },
        },
        fetching: false,
        stale: false,
      },
      reexecute,
    ] as unknown as ReturnType<typeof useQuery>);
  });

  it.each([
    ["the rolls tab", RollsTab, "SESSION" as const],
    ["the timeline tab", TimelineTab, "SESSION" as const],
    ["the timeline tab", TimelineTab, "EVENT" as const],
  ])("%s re-reads on a %s change", (_label, Tab, resource) => {
    const tree = (live: LiveUpdatesValue) => (
      <LiveUpdatesContext.Provider value={live}>
        <Tab campaignId="camp-1" entity={entity} onReportChrome={vi.fn()} />
      </LiveUpdatesContext.Provider>
    );
    const view = render(tree({ seq: 0, changes: [] }));

    view.rerender(tree({ seq: 1, changes: [change(1, resource)] }));

    expect(reexecute).toHaveBeenCalledWith({ requestPolicy: "network-only" });
  });

  it.each([
    ["the rolls tab", RollsTab],
    ["the timeline tab", TimelineTab],
  ])("%s re-reads on its own entity's change only", (_label, Tab) => {
    const tree = (live: LiveUpdatesValue) => (
      <LiveUpdatesContext.Provider value={live}>
        <Tab campaignId="camp-1" entity={entity} onReportChrome={vi.fn()} />
      </LiveUpdatesContext.Provider>
    );
    const view = render(tree({ seq: 0, changes: [] }));

    // Every HP write in combat pings ENTITY for the combatant hit; a window
    // on someone else must not re-read for it.
    view.rerender(
      tree({ seq: 1, changes: [change(1, "ENTITY", "someone-else")] }),
    );
    expect(reexecute).not.toHaveBeenCalled();

    view.rerender(
      tree({
        seq: 2,
        changes: [
          change(1, "ENTITY", "someone-else"),
          change(2, "ENTITY", entity.id),
        ],
      }),
    );
    expect(reexecute).toHaveBeenCalledWith({ requestPolicy: "network-only" });
  });

  // Another participant of one of this entity's events decides what that
  // event's participant list holds for this viewer — but an unrelated
  // entity's HP write must still not re-read the campaign's events.
  it("the timeline tab re-reads when a fellow participant of its events changes", () => {
    vi.mocked(useQuery).mockReturnValue([
      {
        data: {
          events: [
            {
              id: "ev-1",
              title: "The festival",
              occurredAt: "Day 14",
              visibility: "PUBLIC",
              description: null,
              session: null,
              participants: [{ id: entity.id }, { id: "ent-ally" }],
            },
          ],
        },
        fetching: false,
        stale: false,
      },
      reexecute,
    ] as unknown as ReturnType<typeof useQuery>);
    const tree = (live: LiveUpdatesValue) => (
      <LiveUpdatesContext.Provider value={live}>
        <TimelineTab
          campaignId="camp-1"
          entity={entity}
          onReportChrome={vi.fn()}
        />
      </LiveUpdatesContext.Provider>
    );
    const view = render(tree({ seq: 0, changes: [] }));

    view.rerender(tree({ seq: 1, changes: [change(1, "ENTITY", "stranger")] }));
    expect(reexecute).not.toHaveBeenCalled();

    view.rerender(
      tree({
        seq: 2,
        changes: [
          change(1, "ENTITY", "stranger"),
          change(2, "ENTITY", "ent-ally"),
        ],
      }),
    );
    expect(reexecute).toHaveBeenCalledTimes(1);
  });

  it.each([
    ["the rolls tab", RollsTab],
    ["the timeline tab", TimelineTab],
  ])("%s reports a background re-read as not blocking", (_label, Tab) => {
    vi.mocked(useQuery).mockReturnValue([
      {
        data: {
          events: [],
          campaignDiceRolls: { rolls: [], hasMore: false },
        },
        fetching: true,
        stale: false,
      },
      reexecute,
    ] as unknown as ReturnType<typeof useQuery>);
    const report = vi.fn();
    render(<Tab campaignId="camp-1" entity={entity} onReportChrome={report} />);
    expect(report).toHaveBeenLastCalledWith(
      expect.objectContaining({ fetching: false }),
    );
  });

  it.each([
    ["the rolls tab", RollsTab],
    ["the timeline tab", TimelineTab],
  ])("%s reports a first load as blocking", (_label, Tab) => {
    vi.mocked(useQuery).mockReturnValue([
      { data: undefined, fetching: true, stale: false },
      reexecute,
    ] as unknown as ReturnType<typeof useQuery>);
    const report = vi.fn();
    render(<Tab campaignId="camp-1" entity={entity} onReportChrome={report} />);
    expect(report).toHaveBeenLastCalledWith(
      expect.objectContaining({ fetching: true }),
    );
  });

  // Even an empty tab: "no rolls" under a failed read is only as good as the
  // read before it.
  it.each([
    ["the rolls tab", RollsTab, "rolls"],
    ["the timeline tab", TimelineTab, "events"],
  ])("%s keeps its content when a refresh fails", (_label, Tab, noun) => {
    const [answer, run] = vi.mocked(useQuery)({} as never);
    vi.mocked(useQuery).mockReturnValue([
      {
        ...answer,
        error: new CombinedError({ networkError: new Error("offline") }),
      },
      run,
    ] as never);
    render(
      <Tab campaignId="camp-1" entity={entity} onReportChrome={vi.fn()} />,
    );

    expect(screen.getByRole("alert")).toHaveTextContent(
      `Couldn't refresh the ${noun}.`,
    );
    expect(
      screen.getByText(/no dice have been rolled|takes part in no recorded/i),
    ).toBeInTheDocument();
  });
});
