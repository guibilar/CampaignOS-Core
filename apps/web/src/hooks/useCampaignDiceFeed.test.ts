import { act, renderHook } from "@testing-library/react";
import { createElement, type ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { useQuery, useSubscription } from "urql";

import { useCampaignDiceFeed } from "./useCampaignDiceFeed";
import {
  LiveUpdatesContext,
  type LiveChange,
  type LiveUpdatesValue,
} from "../lib/LiveUpdatesContext";

vi.mock("urql", () => ({ useQuery: vi.fn(), useSubscription: vi.fn() }));
vi.mock("./useConnectionStatus", () => ({ useReconnectRefetch: () => {} }));

function roll(n: number) {
  return {
    id: `r${String(n).padStart(3, "0")}`,
    createdAt: new Date(Date.UTC(2026, 0, 1, 0, 0, n)).toISOString(),
  };
}

// Pages are served from this table by the `before` variable, newest first:
// rolls r010 down to r001, two per page.
let all = [10, 9, 8, 7, 6, 5, 4, 3, 2, 1].map(roll);
let reexecute: (opts: unknown) => void;
// What the OnCampaignDiceRolled subscription has accumulated so far.
let liveRows: ReturnType<typeof roll>[] = [];
// Cleared when the server's data changes, standing in for the network read
// a cache-and-network query makes after a variables change.
const cache = new Map<string, unknown>();

function pageFor(before: string | undefined) {
  const start = before ? all.findIndex((row) => row.id === before) + 1 : 0;
  const rolls = all.slice(start, start + 2);
  const last = rolls[rolls.length - 1];
  return {
    campaignDiceRolls: {
      rolls,
      hasMore: start + 2 < all.length,
      nextBefore: last?.id ?? null,
    },
  };
}

function setup() {
  reexecute = vi.fn();
  // One stable object per (page, version), the way urql hands back the same
  // result until something re-executes it.
  let version = 0;
  cache.clear();
  vi.mocked(useQuery).mockImplementation(((args: {
    variables: { before?: string };
  }) => {
    const key = `${args.variables.before ?? ""}@${version}`;
    if (!cache.has(key)) {
      cache.set(key, pageFor(args.variables.before));
    }
    return [
      {
        data: cache.get(key),
        fetching: false,
        stale: false,
      },
      (opts: unknown) => {
        version += 1;
        reexecute(opts);
      },
    ];
  }) as never);
  vi.mocked(useSubscription).mockImplementation((() => [
    { data: liveRows },
  ]) as never);
}

function wrapperWith(value: { current: LiveUpdatesValue }) {
  return ({ children }: { children: ReactNode }) =>
    createElement(
      LiveUpdatesContext.Provider,
      { value: value.current },
      children,
    );
}

function ping(
  live: { current: LiveUpdatesValue },
  resource: LiveChange["resource"],
) {
  const seq = live.current.seq + 1;
  live.current = {
    seq,
    changes: [
      ...live.current.changes,
      { seq, resource, action: "UPDATED", id: null, actorUserId: null },
    ],
  };
}

describe("useCampaignDiceFeed", () => {
  beforeEach(() => {
    all = [10, 9, 8, 7, 6, 5, 4, 3, 2, 1].map(roll);
    liveRows = [];
    setup();
  });

  it("asks again for a page that failed to load", () => {
    const { result, rerender } = renderHook(() =>
      useCampaignDiceFeed({ campaignId: "camp-1", pageSize: 2 }),
    );
    const answer = vi.mocked(useQuery).getMockImplementation()!;
    vi.mocked(useQuery).mockImplementation(((args: never) => {
      const [state, run] = answer(args);
      return [{ ...state, data: undefined, error: new Error("502") }, run];
    }) as never);
    act(() => result.current.loadMore());
    rerender();
    expect(result.current.rolls.map((r) => r.id)).toEqual(["r010", "r009"]);

    act(() => result.current.loadMore());

    expect(reexecute).toHaveBeenCalledWith({ requestPolicy: "network-only" });
  });

  // Every entity save pings — each HP write mid-combat. A reader scrolled
  // back through history must keep what they loaded.
  it("keeps older loaded pages on an entity ping, refreshing only the newest", () => {
    const live = { current: { seq: 0, changes: [] } as LiveUpdatesValue };
    const { result, rerender } = renderHook(
      () => useCampaignDiceFeed({ campaignId: "c1", pageSize: 2 }),
      { wrapper: wrapperWith(live) },
    );
    act(() => result.current.loadMore());
    rerender();
    act(() => result.current.loadMore());
    rerender();
    expect(result.current.rolls.map((r) => r.id)).toEqual([
      "r010",
      "r009",
      "r008",
      "r007",
      "r006",
      "r005",
    ]);

    // r009 became hidden from this viewer.
    all = all.filter((row) => row.id !== "r009");
    cache.clear();
    act(() => ping(live, "ENTITY"));
    rerender();
    rerender();

    expect(result.current.rolls.map((r) => r.id)).toEqual([
      "r010",
      "r008",
      "r007",
      "r006",
      "r005",
    ]);
  });

  it("replaces everything on a session ping", () => {
    const live = { current: { seq: 0, changes: [] } as LiveUpdatesValue };
    const { result, rerender } = renderHook(
      () => useCampaignDiceFeed({ campaignId: "c1", pageSize: 2 }),
      { wrapper: wrapperWith(live) },
    );
    act(() => result.current.loadMore());
    rerender();
    expect(result.current.rolls).toHaveLength(4);

    act(() => ping(live, "SESSION"));
    rerender();
    rerender();

    expect(result.current.rolls.map((r) => r.id)).toEqual(["r010", "r009"]);
  });

  // A roll delivered live, for an NPC the Storyteller then hides: the entity ping's
  // fresh page no longer returns it, and the live list must not keep merging
  // it back in.
  it("drops a live-delivered roll that an entity ping's fresh page no longer returns", () => {
    const live = { current: { seq: 0, changes: [] } as LiveUpdatesValue };
    const { result, rerender } = renderHook(
      () => useCampaignDiceFeed({ campaignId: "c1", pageSize: 2 }),
      { wrapper: wrapperWith(live) },
    );
    act(() => result.current.loadMore());
    rerender();

    // r011 is rolled and delivered live.
    all = [roll(11), ...all];
    liveRows = [roll(11)];
    rerender();
    expect(result.current.rolls.map((r) => r.id)).toEqual([
      "r011",
      "r010",
      "r009",
      "r008",
      "r007",
    ]);

    // Its NPC is hidden from this viewer.
    all = all.filter((row) => row.id !== "r011");
    cache.clear();
    act(() => ping(live, "ENTITY"));
    rerender();
    rerender();

    expect(result.current.rolls.map((r) => r.id)).toEqual([
      "r010",
      "r009",
      "r008",
      "r007",
    ]);
  });

  // More live rolls than one page: the fresh newest page covers only the
  // newest two, so an older live one is outside its span and kept, the way
  // an older loaded page is.
  it("keeps live rolls older than the fresh page's span on an entity ping", () => {
    const live = { current: { seq: 0, changes: [] } as LiveUpdatesValue };
    const { result, rerender } = renderHook(
      () => useCampaignDiceFeed({ campaignId: "c1", pageSize: 2 }),
      { wrapper: wrapperWith(live) },
    );
    rerender();

    all = [roll(14), roll(13), roll(12), roll(11), ...all];
    liveRows = [roll(11), roll(12), roll(13), roll(14)];
    rerender();

    // r014 hidden; the fresh page is now r013, r012.
    all = all.filter((row) => row.id !== "r014");
    cache.clear();
    act(() => ping(live, "ENTITY"));
    rerender();
    rerender();
    expect(result.current.rolls.map((r) => r.id)).toEqual([
      "r013",
      "r012",
      "r011",
      "r010",
      "r009",
    ]);

    // A roll delivered after the refresh still shows.
    all = [roll(15), ...all];
    liveRows = [...liveRows, roll(15)];
    rerender();
    expect(result.current.rolls.map((r) => r.id)).toEqual([
      "r015",
      "r013",
      "r012",
      "r011",
      "r010",
      "r009",
    ]);
  });
});
