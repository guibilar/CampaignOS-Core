import { act, renderHook } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import {
  MapFocusContext,
  useMapFocus,
  useMapFocusState,
} from "./MapFocusContext";

describe("useMapFocus", () => {
  it("throws when used outside a MapFocusContext.Provider", () => {
    expect(() => renderHook(() => useMapFocus())).toThrow(
      "useMapFocus must be used within a MapFocusContext.Provider",
    );
  });

  it("returns the provided api when a provider is present", () => {
    const api = {
      request: null,
      focus: () => {},
      handledRequestId: null,
      markHandled: () => {},
      sync: null,
      pushSync: () => {},
      handledSyncId: null,
      markSyncHandled: () => {},
    };
    const { result } = renderHook(() => useMapFocus(), {
      wrapper: ({ children }) => (
        <MapFocusContext.Provider value={api}>
          {children}
        </MapFocusContext.Provider>
      ),
    });

    expect(result.current).toBe(api);
  });
});

describe("useMapFocusState", () => {
  it("starts with no pending request", () => {
    const { result } = renderHook(() => useMapFocusState());

    expect(result.current.request).toBeNull();
  });

  it("records a focus() call as the pending request, stamped with a fresh requestId", () => {
    const { result } = renderHook(() => useMapFocusState());

    act(() => {
      result.current.focus({
        mapId: "map-1",
        kind: "marker",
        featureId: "mk-1",
        position: { lat: 1, lng: 2 },
      });
    });

    expect(result.current.request).toMatchObject({
      mapId: "map-1",
      kind: "marker",
      featureId: "mk-1",
      position: { lat: 1, lng: 2 },
    });
    expect(result.current.request?.requestId).toEqual(expect.any(String));
  });

  it("stamps a new requestId on every call, even for the same target", () => {
    const { result } = renderHook(() => useMapFocusState());

    act(() => {
      result.current.focus({
        mapId: "map-1",
        kind: "marker",
        featureId: "mk-1",
        position: { lat: 1, lng: 2 },
      });
    });
    const first = result.current.request?.requestId;

    act(() => {
      result.current.focus({
        mapId: "map-1",
        kind: "marker",
        featureId: "mk-1",
        position: { lat: 1, lng: 2 },
      });
    });
    const second = result.current.request?.requestId;

    expect(second).not.toEqual(first);
  });
});
