import { act, renderHook } from "@testing-library/react";
import { beforeEach, describe, expect, it } from "vitest";

import { useMapViewport } from "./useMapViewport";

beforeEach(() => {
  localStorage.clear();
});

const viewport1 = { center: { lat: 10, lng: 20 }, zoom: 5 };
const viewport2 = { center: { lat: -3, lng: 45 }, zoom: 9 };

describe("useMapViewport", () => {
  it("starts with no saved viewport when nothing is stored", () => {
    const { result } = renderHook(() =>
      useMapViewport("camp-1", "map-1", "tiles"),
    );

    expect(result.current.savedViewport).toBeNull();
  });

  it("records a viewport and persists it, readable by a fresh hook instance", () => {
    const { result, unmount } = renderHook(() =>
      useMapViewport("camp-1", "map-1", "tiles"),
    );
    act(() => result.current.recordViewport(viewport1));
    unmount();

    const { result: fresh } = renderHook(() =>
      useMapViewport("camp-1", "map-1", "tiles"),
    );
    expect(fresh.current.savedViewport).toEqual(viewport1);
  });

  it("scopes storage per map, not just per campaign", () => {
    const { result: mapA } = renderHook(() =>
      useMapViewport("camp-1", "map-a", "tiles"),
    );
    act(() => mapA.current.recordViewport(viewport1));

    const { result: mapB } = renderHook(() =>
      useMapViewport("camp-1", "map-b", "tiles"),
    );
    expect(mapB.current.savedViewport).toBeNull();
  });

  it("re-derives the saved viewport when the caller switches to a different map", () => {
    const { result: mapA } = renderHook(() =>
      useMapViewport("camp-1", "map-a", "tiles"),
    );
    act(() => mapA.current.recordViewport(viewport1));

    const { result: mapB } = renderHook(() =>
      useMapViewport("camp-1", "map-b", "tiles"),
    );
    act(() => mapB.current.recordViewport(viewport2));

    const { result, rerender } = renderHook(
      ({ mapId }) => useMapViewport("camp-1", mapId, "tiles"),
      { initialProps: { mapId: "map-a" } },
    );
    expect(result.current.savedViewport).toEqual(viewport1);

    rerender({ mapId: "map-b" });
    expect(result.current.savedViewport).toEqual(viewport2);
  });

  it("scopes storage per campaign too", () => {
    const { result: campaignA } = renderHook(() =>
      useMapViewport("camp-a", "map-1", "tiles"),
    );
    act(() => campaignA.current.recordViewport(viewport1));

    const { result: campaignB } = renderHook(() =>
      useMapViewport("camp-b", "map-1", "tiles"),
    );
    expect(campaignB.current.savedViewport).toBeNull();
  });
});

describe("useMapViewport coordinate space", () => {
  beforeEach(() => {
    localStorage.clear();
  });

  it("ignores a camera recorded in a different coordinate space", () => {
    const viewport = { center: { lat: 20, lng: 0 }, zoom: 3 };
    const { result: tiles } = renderHook(() =>
      useMapViewport("camp-1", "map-1", "tiles"),
    );
    act(() => tiles.current.recordViewport(viewport));

    const { result: image } = renderHook(() =>
      useMapViewport("camp-1", "map-1", "image:/uploads/map-1/a.png"),
    );
    expect(image.current.savedViewport).toBeNull();

    const { result: tilesAgain } = renderHook(() =>
      useMapViewport("camp-1", "map-1", "tiles"),
    );
    expect(tilesAgain.current.savedViewport).toEqual(viewport);
  });

  it("re-reads when the space changes on a mounted hook", () => {
    const viewport = { center: { lat: 100, lng: 200 }, zoom: -1 };
    const space = "image:/uploads/map-1/a.png";
    localStorage.setItem(
      "campaignos:mapViewport:camp-1:map-1",
      JSON.stringify({ ...viewport, space }),
    );
    const { result, rerender } = renderHook(
      ({ current }) => useMapViewport("camp-1", "map-1", current),
      { initialProps: { current: "tiles" } },
    );
    expect(result.current.savedViewport).toBeNull();
    rerender({ current: space });
    expect(result.current.savedViewport).toEqual(viewport);
  });

  it("ignores an untagged value saved before spaces existed", () => {
    localStorage.setItem(
      "campaignos:mapViewport:camp-1:map-1",
      JSON.stringify({ center: { lat: 1, lng: 2 }, zoom: 4 }),
    );
    const { result } = renderHook(() =>
      useMapViewport("camp-1", "map-1", "tiles"),
    );
    expect(result.current.savedViewport).toBeNull();
  });
});
