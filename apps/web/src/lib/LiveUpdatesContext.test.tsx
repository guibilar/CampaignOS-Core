import type { ReactNode } from "react";
import { act, renderHook } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { useSubscription } from "urql";

import { connectionStatusStore } from "./connectionStatus";
import {
  LiveUpdatesContext,
  useCampaignLiveUpdates,
  useLiveRefresh,
} from "./LiveUpdatesContext";
import type { LiveChange, LiveUpdatesValue } from "./LiveUpdatesContext";

vi.mock("urql", async (importOriginal) => {
  const actual = await importOriginal<typeof import("urql")>();
  return { ...actual, useSubscription: vi.fn() };
});

function change(overrides: Partial<LiveChange> = {}): LiveChange {
  return {
    seq: 1,
    resource: "ENTITY",
    action: "UPDATED",
    id: "entity-1",
    actorUserId: "someone-else",
    ...overrides,
  };
}

function streamOf(changes: LiveChange[]): LiveUpdatesValue {
  return { seq: changes.at(-1)?.seq ?? 0, changes };
}

function wrapperFor(value: LiveUpdatesValue | null) {
  return function Wrapper({ children }: { children: ReactNode }) {
    return (
      <LiveUpdatesContext.Provider value={value}>
        {children}
      </LiveUpdatesContext.Provider>
    );
  };
}

describe("useLiveRefresh", () => {
  it("does nothing with no provider above it", () => {
    // What keeps every window renderable on its own — which is how the window
    // tests mount them.
    const refetch = vi.fn();

    renderHook(() => useLiveRefresh(["ENTITY"], refetch));

    expect(refetch).not.toHaveBeenCalled();
  });

  it("ignores the changes that arrived before it mounted", () => {
    // A window opened mid-session has just read the data; replaying the
    // session's history at it would be a burst of reads for nothing.
    const refetch = vi.fn();

    renderHook(() => useLiveRefresh(["ENTITY"], refetch), {
      wrapper: wrapperFor(streamOf([change({ seq: 1 }), change({ seq: 2 })])),
    });

    expect(refetch).not.toHaveBeenCalled();
  });
});

/**
 * The interesting behaviour is "what happens when the stream advances", which
 * means re-rendering under a changed provider value — so these drive the
 * provider directly rather than through renderHook's props.
 */
describe("useLiveRefresh reacting to the stream", () => {
  function setup(
    resources: Parameters<typeof useLiveRefresh>[0],
    options: Parameters<typeof useLiveRefresh>[2] = {},
  ) {
    const refetch = vi.fn();
    let value: LiveUpdatesValue = streamOf([]);
    const Wrapper = ({ children }: { children: ReactNode }) => (
      <LiveUpdatesContext.Provider value={value}>
        {children}
      </LiveUpdatesContext.Provider>
    );
    const { rerender } = renderHook(
      () => useLiveRefresh(resources, refetch, options),
      { wrapper: Wrapper },
    );

    return {
      refetch,
      advance(next: LiveUpdatesValue) {
        value = next;
        rerender();
      },
    };
  }

  it("re-reads when a resource it renders changes", () => {
    const { refetch, advance } = setup(["COUNTER"]);

    advance(streamOf([change({ seq: 1, resource: "COUNTER" })]));

    expect(refetch).toHaveBeenCalledTimes(1);
  });

  it("stays put for a resource it does not render", () => {
    const { refetch, advance } = setup(["COUNTER"]);

    advance(streamOf([change({ seq: 1, resource: "NOTE" })]));

    expect(refetch).not.toHaveBeenCalled();
  });

  it("re-reads for any resource when the viewer's own membership changes", () => {
    // Promoted or demoted: what every window may show has moved.
    const { refetch, advance } = setup(["COUNTER"]);

    advance({
      ...streamOf([change({ seq: 1, resource: "MEMBER", id: "me" })]),
      viewerId: "me",
    });

    expect(refetch).toHaveBeenCalledTimes(1);
  });

  it("stays put for another member's role change", () => {
    const { refetch, advance } = setup(["COUNTER"]);

    advance({
      ...streamOf([change({ seq: 1, resource: "MEMBER", id: "someone-else" })]),
      viewerId: "me",
    });

    expect(refetch).not.toHaveBeenCalled();
  });

  it("sees every change in a batch, not just the last one", () => {
    // The reason the stream is a numbered log rather than "the latest event":
    // two changes landing in one React batch would otherwise collapse into
    // one decision, and the relevant one could be the one that was dropped.
    const { refetch, advance } = setup(["COUNTER"]);

    advance(
      streamOf([
        change({ seq: 1, resource: "COUNTER" }),
        change({ seq: 2, resource: "NOTE" }),
      ]),
    );

    expect(refetch).toHaveBeenCalledTimes(1);
  });

  it("re-reads when it cannot tell what it missed", () => {
    // The log is bounded. A consumer that fell behind it is not left
    // confidently stale — it re-reads unconditionally.
    const { refetch, advance } = setup(["COUNTER"]);

    advance({ seq: 500, changes: [change({ seq: 500, resource: "NOTE" })] });

    expect(refetch).toHaveBeenCalledTimes(1);
  });

  it("narrows to one row when given an id", () => {
    const { refetch, advance } = setup(["NOTE"], { id: "note-1" });

    advance(streamOf([change({ seq: 1, resource: "NOTE", id: "note-2" })]));
    expect(refetch).not.toHaveBeenCalled();

    advance(
      streamOf([
        change({ seq: 1, resource: "NOTE", id: "note-2" }),
        change({ seq: 2, resource: "NOTE", id: "note-1" }),
      ]),
    );
    expect(refetch).toHaveBeenCalledTimes(1);
  });

  it("still re-reads a narrowed window when the change names no row", () => {
    // A null id means "you are not being told which" — which is exactly what
    // a Player is told when the Storyteller hides the note they are reading.
    // Dropping it would freeze that window on material it may no longer see.
    const { refetch, advance } = setup(["NOTE"], { id: "note-1" });

    advance(streamOf([change({ seq: 1, resource: "NOTE", id: null })]));

    expect(refetch).toHaveBeenCalledTimes(1);
  });

  it("can be told an unnamed change cannot be one of its rows", () => {
    const { refetch, advance } = setup(["ENTITY"], {
      ids: new Set<string>(),
      unnamed: false,
    });

    advance(streamOf([change({ seq: 1, id: null })]));
    expect(refetch).not.toHaveBeenCalled();
  });

  it("coalesces a burst into one re-read when debounced", () => {
    vi.useFakeTimers();
    try {
      const { refetch, advance } = setup(["ENTITY"], { debounceMs: 500 });
      const burst: LiveChange[] = [];
      for (let seq = 1; seq <= 4; seq += 1) {
        burst.push(change({ seq }));
        advance(streamOf([...burst]));
        act(() => {
          vi.advanceTimersByTime(200);
        });
      }
      expect(refetch).not.toHaveBeenCalled();
      act(() => {
        vi.advanceTimersByTime(500);
      });
      expect(refetch).toHaveBeenCalledTimes(1);
    } finally {
      vi.useRealTimers();
    }
  });

  it("can ignore the echo of this client's own change", () => {
    const { refetch, advance } = setup(["ENTITY"], {
      ignoreOwnChanges: true,
      currentUserId: "me",
    });

    advance(streamOf([change({ seq: 1, actorUserId: "me" })]));
    expect(refetch).not.toHaveBeenCalled();

    advance(
      streamOf([
        change({ seq: 1, actorUserId: "me" }),
        change({ seq: 2, actorUserId: "someone-else" }),
      ]),
    );
    expect(refetch).toHaveBeenCalledTimes(1);
  });

  it("keeps the echo by default", () => {
    // Suppressing it is only correct for a window that really did apply the
    // whole change locally, so it is opt-in.
    const { refetch, advance } = setup(["ENTITY"]);

    advance(streamOf([change({ seq: 1, actorUserId: "me" })]));

    expect(refetch).toHaveBeenCalledTimes(1);
  });
});

describe("useCampaignLiveUpdates", () => {
  function subscriptionReducer() {
    // urql calls the reducer per event; this captures it so the accumulation
    // can be exercised without a live transport.
    const calls: ((
      previous: LiveUpdatesValue | undefined,
      response: { campaignDataChanged: LiveChange | null },
    ) => LiveUpdatesValue)[] = [];

    vi.mocked(useSubscription).mockImplementation(((
      _args: unknown,
      reducer: (typeof calls)[number],
    ) => {
      calls.push(reducer);
      return [{ data: undefined, fetching: false, stale: false }, vi.fn()];
    }) as unknown as typeof useSubscription);

    renderHook(() => useCampaignLiveUpdates("campaign-1"));

    return calls[0];
  }

  it("numbers each change and keeps the tail in order", () => {
    const reduce = subscriptionReducer();

    const first = reduce(undefined, {
      campaignDataChanged: change({ seq: 0, resource: "ENTITY" }),
    });
    const second = reduce(first, {
      campaignDataChanged: change({ seq: 0, resource: "NOTE" }),
    });

    expect(second.seq).toBe(2);
    expect(second.changes.map((entry) => entry.resource)).toEqual([
      "ENTITY",
      "NOTE",
    ]);
    expect(second.changes.map((entry) => entry.seq)).toEqual([1, 2]);
  });

  it("holds its ground on an event the server dropped for us", () => {
    // A null payload means this subscriber was removed, demoted or banned
    // since the stream opened — it is not news that something changed.
    const reduce = subscriptionReducer();

    const first = reduce(undefined, {
      campaignDataChanged: change({ resource: "ENTITY" }),
    });
    const second = reduce(first, { campaignDataChanged: null });

    expect(second).toBe(first);
  });

  it("bounds the log", () => {
    const reduce = subscriptionReducer();

    let value: LiveUpdatesValue | undefined;
    for (let index = 0; index < 150; index += 1) {
      value = reduce(value, { campaignDataChanged: change() });
    }

    expect(value?.seq).toBe(150);
    expect(value?.changes).toHaveLength(100);
    // The tail, not the head: what a consumer needs is what it has not seen.
    expect(value?.changes[99].seq).toBe(150);
  });
});

// The pub/sub has no replay, so a socket that dropped and came back missed an
// unknown number of changes. That is reported through the stream itself rather
// than as a second recovery path — see the `useMemo` in useCampaignLiveUpdates.
describe("useCampaignLiveUpdates — reconnections", () => {
  function renderStream(data: LiveUpdatesValue | undefined) {
    vi.mocked(useSubscription).mockImplementation((() => [
      { data, fetching: false, stale: false },
      vi.fn(),
    ]) as unknown as typeof useSubscription);

    return renderHook(() => useCampaignLiveUpdates("campaign-1"));
  }

  it("hands back the untouched stream before anything has reconnected", () => {
    const stream = streamOf([change({ seq: 1 })]);
    const { result } = renderStream(stream);

    // Same object identity, not a copy: that is what stops every consumer's
    // effect re-running on an unrelated render.
    expect(result.current).toBe(stream);
  });

  it("jumps the stream past what the log can account for", () => {
    connectionStatusStore.handlers.connected({}, {}, false);
    const before = connectionStatusStore.getSnapshot().resumes;

    const { result, rerender } = renderStream(streamOf([change({ seq: 1 })]));
    const seqBefore = result.current.seq;

    act(() => {
      connectionStatusStore.handlers.closed();
      connectionStatusStore.handlers.connected({}, {}, true);
    });
    rerender();

    const resumed = connectionStatusStore.getSnapshot().resumes - before;
    // CHANGE_LOG_LIMIT is 100, so one resume is worth 101 — the smallest jump
    // the bounded log provably cannot explain.
    expect(result.current.seq - seqBefore).toBe(101 * resumed);
  });

  it("moves the log entries by the same offset as seq", () => {
    const { result, rerender } = renderStream(streamOf([change({ seq: 7 })]));
    const entryBefore = result.current.changes[0].seq;
    const seqBefore = result.current.seq;

    act(() => {
      connectionStatusStore.handlers.closed();
      connectionStatusStore.handlers.connected({}, {}, true);
    });
    rerender();

    // Both halves move together. This is the whole correctness argument, and
    // this assertion is the one that enforces it: advancing `seq` alone would
    // leave every consumer's seenRef above every entry's seq, so `fresh` would
    // be empty forever and every window would re-read on every unrelated change
    // for the rest of the session. Negative-tested — reverting the `.map` here
    // to `base.changes` fails this and nothing else.
    expect(result.current.seq - seqBefore).toBe(
      result.current.changes[0].seq - entryBefore,
    );
  });
});

describe("useLiveRefresh — after a reconnection", () => {
  function setup(resources: Parameters<typeof useLiveRefresh>[0]) {
    const refetch = vi.fn();
    let value: LiveUpdatesValue = streamOf([]);
    const Wrapper = ({ children }: { children: ReactNode }) => (
      <LiveUpdatesContext.Provider value={value}>
        {children}
      </LiveUpdatesContext.Provider>
    );
    const { rerender } = renderHook(() => useLiveRefresh(resources, refetch), {
      wrapper: Wrapper,
    });

    return {
      refetch,
      advance(next: LiveUpdatesValue) {
        value = next;
        rerender();
      },
    };
  }

  const RESUME_OFFSET = 101;

  it("re-reads unconditionally, whatever it renders", () => {
    const { refetch, advance } = setup(["COUNTER"]);

    // A resume with nothing in the log to explain it — no COUNTER change in
    // sight, and it must still re-read, because it cannot know what it missed.
    advance({ seq: RESUME_OFFSET, changes: [] });

    expect(refetch).toHaveBeenCalledTimes(1);
  });

  // The behaviour the offset arithmetic exists to preserve: a resume fires
  // once and filtering carries on as before. Stated against the contract, so it
  // holds whatever produced the stream — the test that actually catches the
  // naive "bump seq, leave the entries" version is "moves the log entries by
  // the same offset as seq" above, which was confirmed to fail against it.
  it("goes back to filtering by resource afterwards", () => {
    const { refetch, advance } = setup(["COUNTER"]);

    advance({ seq: RESUME_OFFSET, changes: [] });
    expect(refetch).toHaveBeenCalledTimes(1);

    // A NOTE change, offset into the same coordinate system the resumed stream
    // now uses. This window does not render notes, so it must not re-read.
    advance({
      seq: RESUME_OFFSET + 1,
      changes: [change({ seq: RESUME_OFFSET + 1, resource: "NOTE" })],
    });

    expect(refetch).toHaveBeenCalledTimes(1);
  });

  it("still re-reads for a resource it does render afterwards", () => {
    const { refetch, advance } = setup(["COUNTER"]);

    advance({ seq: RESUME_OFFSET, changes: [] });
    advance({
      seq: RESUME_OFFSET + 1,
      changes: [
        change({ seq: RESUME_OFFSET + 1, resource: "COUNTER", id: null }),
      ],
    });

    expect(refetch).toHaveBeenCalledTimes(2);
  });
});
