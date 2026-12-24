import { createContext, useCallback, useContext, useState } from "react";

import type { MapPosition, MapViewport } from "../components/MapCanvas";

// What "show me on the map" (KAN-227) hands from an entity's Map
// Appearances tab across to the Maps window: same-user, same-browser,
// window-to-window — a plain client-side channel rather than a GraphQL
// mutation/subscription (that transport is reserved for forceSyncViewport,
// which crosses users — see MapsWindow's own comment on the distinction).
export interface MapFocusRequest {
  mapId: string;
  kind: "marker" | "territory";
  featureId: string;
  position: MapPosition;
  // Distinguishes one request from the next even when the target hasn't
  // moved, so clicking the same appearance twice still re-centres — a
  // plain (mapId, featureId, position) triple wouldn't look "new" to
  // whoever only compares by value (MapCanvas's own MapViewportApplier).
  requestId: string;
}

// A Storyteller's "sync view to players" as received by this client. Owned
// here, not by the Maps window, for the same reason as the focus request:
// that window's content unmounts while minimized or closed (and the mobile
// shell only mounts the app in front), so a subscription living inside it
// silently dropped every sync sent while it wasn't showing.
export interface MapSyncRequest {
  mapId: string;
  viewport: MapViewport;
  requestId: string;
}

export interface MapFocusApi {
  request: MapFocusRequest | null;
  focus: (request: Omit<MapFocusRequest, "requestId">) => void;
  // The request the Maps window last acted on. Kept here, beside the
  // request, rather than in the Maps window: that window's content unmounts
  // whenever it is minimized or closed, and a "handled" marker that died
  // with it made every remount treat the session's last request as new —
  // jumping back to an old pin on a map the reader had since left.
  handledRequestId: string | null;
  markHandled: (requestId: string) => void;
  sync: MapSyncRequest | null;
  pushSync: (next: Omit<MapSyncRequest, "requestId">) => void;
  handledSyncId: string | null;
  markSyncHandled: (requestId: string) => void;
}

export const MapFocusContext = createContext<MapFocusApi | null>(null);

// Owned once by CampaignDesktopPage (mirroring DesktopWindowsContext) and
// shared with an entity window's Map Appearances tab (which requests a
// focus) and the Maps window (which applies it) — siblings, not ancestor/
// descendant, so this has to be a context rather than component-local state.
export function useMapFocusState(): MapFocusApi {
  const [request, setRequest] = useState<MapFocusRequest | null>(null);

  const [handledRequestId, setHandledRequestId] = useState<string | null>(null);

  const focus = useCallback((next: Omit<MapFocusRequest, "requestId">) => {
    setRequest({ ...next, requestId: crypto.randomUUID() });
  }, []);

  const markHandled = useCallback((requestId: string) => {
    setHandledRequestId(requestId);
  }, []);

  const [sync, setSync] = useState<MapSyncRequest | null>(null);
  const [handledSyncId, setHandledSyncId] = useState<string | null>(null);

  const pushSync = useCallback((next: Omit<MapSyncRequest, "requestId">) => {
    setSync({ ...next, requestId: crypto.randomUUID() });
  }, []);

  const markSyncHandled = useCallback((requestId: string) => {
    setHandledSyncId(requestId);
  }, []);

  return {
    request,
    focus,
    handledRequestId,
    markHandled,
    sync,
    pushSync,
    handledSyncId,
    markSyncHandled,
  };
}

export function useMapFocus(): MapFocusApi {
  const ctx = useContext(MapFocusContext);
  if (!ctx) {
    throw new Error(
      "useMapFocus must be used within a MapFocusContext.Provider",
    );
  }
  return ctx;
}
