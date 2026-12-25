import { act, renderHook } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { useQuery, useSubscription } from "urql";

import { useCombatStateJson } from "./useCombatStateJson";

vi.mock("urql", async (importOriginal) => {
  const actual = await importOriginal<typeof import("urql")>();
  return { ...actual, useQuery: vi.fn(), useSubscription: vi.fn() };
});

vi.mock("./useConnectionStatus", () => ({ useReconnectRefetch: vi.fn() }));

const idle = { data: undefined, fetching: false, stale: false };

beforeEach(() => {
  vi.mocked(useQuery).mockReturnValue([idle, vi.fn()] as never);
  vi.mocked(useSubscription).mockReturnValue([idle, vi.fn()] as never);
});

function queryArgs() {
  return vi.mocked(useQuery).mock.calls.at(-1)![0] as unknown as {
    pause?: boolean;
    variables: { pluginId: string };
  };
}

describe("useCombatStateJson", () => {
  // The server refuses plugin state for a core-only campaign, so the hook
  // must not ask: it used to fall back to the first plugin with combat and
  // query that slot on every page load of every campaign.
  it("reads nothing for a campaign that declares no system", () => {
    renderHook(() => useCombatStateJson("camp-1", null));

    expect(queryArgs().pause).toBe(true);
    const sub = vi.mocked(useSubscription).mock.calls.at(-1)![0] as {
      pause?: boolean;
    };
    expect(sub.pause).toBe(true);
  });

  it("reads nothing for a system without combat", () => {
    renderHook(() => useCombatStateJson("camp-1", "otherworld"));

    expect(queryArgs().pause).toBe(true);
  });

  it("reads the campaign's own system's combat slot", () => {
    renderHook(() => useCombatStateJson("camp-1", "lanternfall"));

    expect(queryArgs().pause).toBe(false);
    expect(queryArgs().variables.pluginId).toBe("lanternfall");
  });

  describe("which source is newer", () => {
    function queried(state: string | null) {
      return {
        data: { pluginState: { state } },
        fetching: false,
        stale: false,
      };
    }
    function delivered(state: string | null) {
      return {
        data: { pluginStateChanged: { state } },
        fetching: false,
        stale: false,
      };
    }

    // A 502 on a re-read used to read as "no fight is running".
    it.each(["query", "live"])(
      "keeps the state known from the %s when a re-read fails",
      (source) => {
        vi.mocked(useQuery).mockReturnValue([
          queried("round-1"),
          vi.fn(),
        ] as never);
        if (source === "live") {
          vi.mocked(useSubscription).mockReturnValue([
            delivered("round-1"),
            vi.fn(),
          ] as never);
        }
        const { result, rerender } = renderHook(() =>
          useCombatStateJson("camp-1", "lanternfall"),
        );

        act(() => result.current.refetch());
        vi.mocked(useQuery).mockReturnValue([
          { ...queried("round-1"), fetching: true },
          vi.fn(),
        ] as never);
        rerender();
        vi.mocked(useQuery).mockReturnValue([
          { ...idle, error: new Error("502") },
          vi.fn(),
        ] as never);
        rerender();

        expect(result.current.stateJson).toBe("round-1");
        expect(result.current.error).toBeDefined();

        // And the next good answer still counts.
        vi.mocked(useQuery).mockReturnValue([queried(null), vi.fn()] as never);
        if (source === "query") {
          rerender();
          expect(result.current.stateJson).toBeNull();
        }
      },
    );

    it("shows a live event over the query it followed", () => {
      vi.mocked(useQuery).mockReturnValue([
        queried("round-1"),
        vi.fn(),
      ] as never);
      const { result, rerender } = renderHook(() =>
        useCombatStateJson("camp-1", "lanternfall"),
      );
      expect(result.current.stateJson).toBe("round-1");

      vi.mocked(useSubscription).mockReturnValue([
        delivered("round-2"),
        vi.fn(),
      ] as never);
      rerender();

      expect(result.current.stateJson).toBe("round-2");
    });

    // The reconnect case: events were missed while the socket was down, and
    // the catch-up read is the only thing that knows. It used to be ignored
    // for good once any event had arrived.
    it("shows a re-read requested after the last event", () => {
      const reexecute = vi.fn();
      vi.mocked(useQuery).mockReturnValue([
        queried("round-1"),
        reexecute,
      ] as never);
      vi.mocked(useSubscription).mockReturnValue([
        delivered("round-2"),
        vi.fn(),
      ] as never);
      const { result, rerender } = renderHook(() =>
        useCombatStateJson("camp-1", "lanternfall"),
      );
      expect(result.current.stateJson).toBe("round-2");

      act(() => result.current.refetch());
      expect(reexecute).toHaveBeenCalledWith({ requestPolicy: "network-only" });
      vi.mocked(useQuery).mockReturnValue([
        queried("round-4"),
        reexecute,
      ] as never);
      rerender();

      expect(result.current.stateJson).toBe("round-4");
    });

    // Combat started live, then ended while the socket was down: the
    // catch-up read says null — and so did the read before the fight, so a
    // value comparison saw "no change" and the ended fight stayed up.
    it("takes a requested re-read that lands with the same value as before", () => {
      const reexecute = vi.fn();
      vi.mocked(useQuery).mockReturnValue([queried(null), reexecute] as never);
      const { result, rerender } = renderHook(() =>
        useCombatStateJson("camp-1", "lanternfall"),
      );
      vi.mocked(useSubscription).mockReturnValue([
        delivered("round-1"),
        vi.fn(),
      ] as never);
      rerender();
      expect(result.current.stateJson).toBe("round-1");

      act(() => result.current.refetch());
      vi.mocked(useQuery).mockReturnValue([
        { ...queried(null), fetching: true },
        reexecute,
      ] as never);
      rerender();
      vi.mocked(useQuery).mockReturnValue([queried(null), reexecute] as never);
      rerender();

      expect(result.current.stateJson).toBeNull();
    });

    it("keeps a live event over a re-read requested before it arrived", () => {
      const reexecute = vi.fn();
      vi.mocked(useQuery).mockReturnValue([
        queried("round-1"),
        reexecute,
      ] as never);
      const { result, rerender } = renderHook(() =>
        useCombatStateJson("camp-1", "lanternfall"),
      );
      act(() => result.current.refetch());

      vi.mocked(useSubscription).mockReturnValue([
        delivered("round-3"),
        vi.fn(),
      ] as never);
      rerender();
      // The earlier request lands after the event: it is the older answer.
      vi.mocked(useQuery).mockReturnValue([
        queried("round-2"),
        reexecute,
      ] as never);
      rerender();

      expect(result.current.stateJson).toBe("round-3");
    });

    it("treats a delivered null as combat ending, not as no news", () => {
      vi.mocked(useQuery).mockReturnValue([
        queried("round-1"),
        vi.fn(),
      ] as never);
      vi.mocked(useSubscription).mockReturnValue([
        delivered(null),
        vi.fn(),
      ] as never);
      const { result } = renderHook(() =>
        useCombatStateJson("camp-1", "lanternfall"),
      );

      expect(result.current.stateJson).toBeNull();
    });
  });
});
