import { act, renderHook } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const urqlState = vi.hoisted(() => ({
  queryData: undefined as unknown,
  queryStale: false,
  overrides: undefined as unknown,
  reexecute: vi.fn(),
}));
const reconnect = vi.hoisted(() => ({
  catchUp: undefined as (() => void) | undefined,
}));

vi.mock("urql", () => ({
  useQuery: () => [
    {
      data: urqlState.queryData,
      fetching: false,
      error: undefined,
      stale: urqlState.queryStale,
    },
    urqlState.reexecute,
  ],
  useSubscription: () => [{ data: urqlState.overrides }],
}));

const live = vi.hoisted(() => ({
  refetches: new Map<string, () => void>(),
}));

vi.mock("../lib/LiveUpdatesContext", () => ({
  useLiveRefresh: (resources: string[], refetch: () => void) => {
    for (const resource of resources) {
      live.refetches.set(resource, refetch);
    }
  },
}));

vi.mock("./useConnectionStatus", () => ({
  useReconnectRefetch: (refetch: () => void) => {
    reconnect.catchUp = refetch;
  },
}));

import { useCampaignTimers } from "./useCampaignTimers";

const NOW = "2026-06-01T12:00:00.000Z";

function timer(id: string) {
  return {
    id,
    campaignId: "camp-1",
    label: id,
    mode: "STOPWATCH" as const,
    state: "IDLE" as const,
    durationSeconds: null,
    elapsedSeconds: 0,
    startedAt: null,
    roundNumber: 1,
    visibleToPlayers: true,
    autoAdvanceTurn: false,
    serverNow: NOW,
  };
}

beforeEach(() => {
  urqlState.queryData = { campaignTimers: [timer("a")] };
  urqlState.overrides = undefined;
  urqlState.queryStale = false;
  urqlState.reexecute.mockReset();
});

describe("useCampaignTimers clock anchoring", () => {
  function timerAt(serverNow: string) {
    return { ...timer("a"), serverNow };
  }

  // A window mounted late is first handed urql's cached result, whose
  // serverNow is as old as the page. Anchoring on it skewed every running
  // clock by however long the page had been open.
  it("does not anchor the clock on a cached reading", () => {
    const pageOpenedAt = new Date(Date.now() - 10 * 60_000).toISOString();
    urqlState.queryData = { campaignTimers: [timerAt(pageOpenedAt)] };
    urqlState.queryStale = true;

    const { result } = renderHook(() => useCampaignTimers("camp-1"));

    expect(Math.abs(result.current.serverNowMs - Date.now())).toBeLessThan(
      5_000,
    );
  });

  it("anchors on the network reading once it lands", () => {
    const serverAhead = new Date(Date.now() + 60_000).toISOString();
    urqlState.queryData = { campaignTimers: [timerAt(serverAhead)] };

    const { result } = renderHook(() => useCampaignTimers("camp-1"));

    expect(result.current.serverNowMs - Date.now()).toBeGreaterThan(55_000);
    expect(result.current.anchored).toBe(true);
  });

  // Every timer carries the instant its own payload was written. Anchoring on
  // whichever timer happened to be first meant deleting it handed the anchor
  // to the next one's half-hour-old reading, and the offset jumped backwards.
  it("keeps the newest anchor when the first timer is deleted", () => {
    const loadedAt = new Date(Date.now() - 30 * 60_000).toISOString();
    urqlState.queryData = {
      campaignTimers: [
        { ...timer("a"), serverNow: loadedAt },
        { ...timer("b"), serverNow: loadedAt },
      ],
    };

    const { result, rerender } = renderHook(() => useCampaignTimers("camp-1"));
    expect(result.current.serverNowMs - Date.now()).toBeLessThan(-29 * 60_000);

    // A live event for "a", written just now, re-anchors the clock.
    urqlState.overrides = {
      a: { ...timer("a"), serverNow: new Date().toISOString() },
    };
    rerender();
    expect(Math.abs(result.current.serverNowMs - Date.now())).toBeLessThan(
      5_000,
    );

    // "a" is deleted: only "b" and its stale instant are left. The offset
    // must not fall back to it.
    urqlState.overrides = { a: null };
    rerender();
    expect(result.current.timers.map((t) => t.id)).toEqual(["b"]);
    expect(Math.abs(result.current.serverNowMs - Date.now())).toBeLessThan(
      5_000,
    );
  });

  it("anchors on the newest instant whichever timer carries it", () => {
    const ahead = new Date(Date.now() + 60_000).toISOString();
    const old = new Date(Date.now() - 30 * 60_000).toISOString();
    urqlState.queryData = {
      campaignTimers: [
        { ...timer("a"), serverNow: old },
        { ...timer("b"), serverNow: ahead },
      ],
    };

    const { result } = renderHook(() => useCampaignTimers("camp-1"));

    expect(result.current.serverNowMs - Date.now()).toBeGreaterThan(55_000);
  });

  it("reports not anchored while only a cached reading is held", () => {
    urqlState.queryData = {
      campaignTimers: [timerAt(new Date().toISOString())],
    };
    urqlState.queryStale = true;

    const { result } = renderHook(() => useCampaignTimers("camp-1"));

    expect(result.current.anchored).toBe(false);
  });
});

describe("useCampaignTimers reconnect catch-up", () => {
  it("keeps live events visible until the re-read actually lands", () => {
    // A timer created live, after the page's own query ran.
    urqlState.overrides = { b: timer("b") };
    const { result, rerender } = renderHook(() => useCampaignTimers("camp-1"));
    expect(result.current.timers.map((t) => t.id).sort()).toEqual(["a", "b"]);

    act(() => reconnect.catchUp!());
    rerender();

    // Re-read still in flight: "b" must not vanish.
    expect(urqlState.reexecute).toHaveBeenCalled();
    expect(result.current.timers.map((t) => t.id).sort()).toEqual(["a", "b"]);

    // The re-read lands — and it is the authority now.
    urqlState.queryData = { campaignTimers: [timer("a"), timer("b")] };
    rerender();
    expect(result.current.timers.map((t) => t.id).sort()).toEqual(["a", "b"]);
  });
});

describe("useCampaignTimers role changes", () => {
  // A hidden timer is never sent as DELETED to someone who could see it a
  // moment ago, so a demoted Storyteller kept it on screen until a reload.
  it("re-reads when a membership changes", () => {
    renderHook(() => useCampaignTimers("camp-1"));

    act(() => {
      live.refetches.get("MEMBER")?.();
    });

    expect(urqlState.reexecute).toHaveBeenCalledWith({
      requestPolicy: "network-only",
    });
  });
});
