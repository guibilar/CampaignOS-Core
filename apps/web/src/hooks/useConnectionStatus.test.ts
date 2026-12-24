import { act, renderHook } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import { connectionStatusStore } from "../lib/connectionStatus";
import { useReconnectRefetch } from "./useConnectionStatus";

/** Drive the shared store through one reconnection. */
function reconnect() {
  act(() => {
    connectionStatusStore.handlers.closed();
    connectionStatusStore.handlers.connected({}, {}, true);
  });
}

describe("useReconnectRefetch", () => {
  it("re-reads when the socket comes back", () => {
    const refetch = vi.fn();
    renderHook(() => useReconnectRefetch(refetch));

    reconnect();

    expect(refetch).toHaveBeenCalledTimes(1);
  });

  it("does not re-read on mount", () => {
    const refetch = vi.fn();
    // The store is a module singleton, so by the time this runs it may already
    // carry resumes from an earlier test. A hook mounting now has just read and
    // must not read again for a gap that closed before it existed — the same
    // seeding rule useLiveRefresh uses.
    reconnect();

    renderHook(() => useReconnectRefetch(refetch));

    expect(refetch).not.toHaveBeenCalled();
  });

  it("re-reads once per reconnection", () => {
    const refetch = vi.fn();
    renderHook(() => useReconnectRefetch(refetch));

    reconnect();
    reconnect();

    expect(refetch).toHaveBeenCalledTimes(2);
  });

  it("ignores a first connection", () => {
    const refetch = vi.fn();
    renderHook(() => useReconnectRefetch(refetch));

    act(() => {
      connectionStatusStore.handlers.connected({}, {}, false);
    });

    expect(refetch).not.toHaveBeenCalled();
  });

  it("calls the latest callback without re-running on every render", () => {
    const first = vi.fn();
    const second = vi.fn();
    const { rerender } = renderHook(
      ({ refetch }) => useReconnectRefetch(refetch),
      { initialProps: { refetch: first } },
    );

    // An inline arrow at a call site is a new function every render. The hook
    // holds it in a ref so that cannot churn the effect, while still calling
    // the current one.
    rerender({ refetch: second });
    reconnect();

    expect(first).not.toHaveBeenCalled();
    expect(second).toHaveBeenCalledTimes(1);
  });
});
