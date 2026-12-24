import { useCallback, useState } from "react";

import type { MapViewport } from "../components/MapCanvas";

function storageKey(campaignId: string, mapId: string): string {
  return `campaignos:mapViewport:${campaignId}:${mapId}`;
}

// Which coordinate space a remembered camera was recorded in: "tiles" for
// the geographic map, or the image's url for a custom map image. The same
// numbers mean latitude/longitude on one and pixel offsets on the other, so
// a camera saved before an image was added (or removed, or replaced by an
// image of a different size) is wrong on the map as it is now.
export type MapViewportSpace = string;

function loadViewport(
  campaignId: string,
  mapId: string,
  space: MapViewportSpace,
): MapViewport | null {
  try {
    const raw = localStorage.getItem(storageKey(campaignId, mapId));
    if (!raw) {
      return null;
    }
    const parsed = JSON.parse(raw) as
      (Partial<MapViewport> & { space?: unknown }) | null;
    if (
      !parsed ||
      typeof parsed.zoom !== "number" ||
      typeof parsed.center?.lat !== "number" ||
      typeof parsed.center?.lng !== "number"
    ) {
      return null;
    }
    // Untagged values predate the tag and can't be trusted either way.
    if (parsed.space !== space) {
      return null;
    }
    return {
      center: { lat: parsed.center.lat, lng: parsed.center.lng },
      zoom: parsed.zoom,
    };
  } catch {
    return null;
  }
}

// localStorage-backed last-viewed center/zoom for one of a campaign's maps,
// mirroring useRecentEntities/useDesktopLayout's per-campaign localStorage
// precedent — keyed by (campaignId, mapId) now that a campaign can have
// several maps, each worth remembering its own camera position for, and
// tagged with the map's coordinate space (see MapViewportSpace).
// Device-local only (like useRecentEntities before KAN-104's server sync) —
// where you left the camera isn't meaningful to sync across devices.
export function useMapViewport(
  campaignId: string,
  mapId: string,
  space: MapViewportSpace,
) {
  const [savedViewport, setSavedViewport] = useState<MapViewport | null>(() =>
    loadViewport(campaignId, mapId, space),
  );

  // mapId (or the space) changes when the user switches maps, or an image is
  // added or removed, within the same mounted window — re-derive from storage
  // rather than leaving the previous map's viewport applied to the new one.
  const currentKey = `${storageKey(campaignId, mapId)}|${space}`;
  const [lastKey, setLastKey] = useState(currentKey);
  if (currentKey !== lastKey) {
    setLastKey(currentKey);
    setSavedViewport(loadViewport(campaignId, mapId, space));
  }

  const recordViewport = useCallback(
    (viewport: MapViewport) => {
      try {
        localStorage.setItem(
          storageKey(campaignId, mapId),
          JSON.stringify({ ...viewport, space }),
        );
      } catch {
        // Storage full or blocked: the camera just isn't remembered.
      }
    },
    [campaignId, mapId, space],
  );

  return { savedViewport, recordViewport, viewportKey: currentKey };
}
