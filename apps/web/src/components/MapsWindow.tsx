import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { type CombinedError, useMutation, useQuery } from "urql";
import {
  FileJson,
  ImagePlus,
  LandPlot,
  MapPin,
  Plus,
  Radio,
  Settings,
  Trash2,
} from "lucide-react";
import {
  Badge,
  Button,
  EmptyState,
  FormError,
  Icon,
  FormActions,
  IconButton,
  Modal,
  OverflowMenu,
  OverflowMenuItem,
  useFilePicker,
} from "@campaignos/ui";

import { isDrawableTerritoryGeometry } from "@campaignos/domain";
import {
  CampaignDocument,
  DeleteMarkerDocument,
  ForceSyncViewportDocument,
  RemoveMapImageDocument,
  UpdateMarkerDocument,
  UpdateTerritoryDocument,
  UploadMapImageDocument,
} from "../gql/graphql";
import { useAllMaps } from "../hooks/useAllMaps";
import { useAllMarkers } from "../hooks/useAllMarkers";
import { useAllTerritories } from "../hooks/useAllTerritories";
import { useCampaignContext } from "../lib/CampaignContext";
import { useLiveRefresh } from "../lib/LiveUpdatesContext";
import { useAddEditWindow } from "../hooks/useAddEditWindow";
import { useMapViewport } from "../hooks/useMapViewport";
import { useOpenEntityWindow } from "../hooks/useOpenEntityWindow";
import { resolveUploadUrl } from "../lib/apiOrigin";
import { formatGraphQLError } from "../lib/graphqlError";
import {
  STORYTELLER_ONLY_LABEL,
  isHiddenFromPlayers,
} from "../lib/mapVisibility";
import {
  ACCEPTED_IMAGE_TYPES,
  MAX_IMAGE_UPLOAD_BYTES,
  OVERSIZE_IMAGE_MESSAGE,
} from "../lib/imageUploads";
import { useMapFocus } from "../lib/MapFocusContext";
import { ALL_PLAYERS_TARGET } from "../lib/broadcastTarget";
import type { BroadcastTarget } from "../lib/broadcastTarget";
import {
  useWindowChromeSync,
  useWindowUnsavedChanges,
} from "../lib/WindowChromeContext";
import { windowQueryGate } from "./WindowQueryGate";
import { BroadcastTargetPicker } from "./BroadcastTargetPicker";
import { MapCanvas } from "./MapCanvas";
import { MapExportImportModal } from "./MapExportImportModal";
import { MapFormWindow } from "./MapFormWindow";
import type { MapRow } from "./MapFormWindow";
import type {
  MapDrawMode,
  MapLinkedEntity,
  MapMarkerPoint,
  MapPosition,
  MapTerritoryShape,
  MapViewport,
} from "./MapCanvas";
import { MarkerFormWindow } from "./MarkerFormWindow";
import type { MarkerRow } from "./MarkerFormWindow";
import { TerritoryFormWindow } from "./TerritoryFormWindow";
import type { TerritoryRow } from "./TerritoryFormWindow";
import { useLatestError } from "../hooks/useLatestError";
import styles from "./MapsWindow.module.css";

const COORDINATE_DECIMALS = 6;

const LIVE_REFRESH_DEBOUNCE_MS = 300;

// Trailing-edge debounce with a stable identity. A pending call is dropped
// on unmount: there is no window left to refresh.
function useDebouncedCallback(callback: () => void, delayMs: number) {
  const callbackRef = useRef(callback);
  useEffect(() => {
    callbackRef.current = callback;
  }, [callback]);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(
    () => () => {
      if (timerRef.current !== null) {
        clearTimeout(timerRef.current);
        timerRef.current = null;
      }
    },
    [],
  );

  return useCallback(() => {
    if (timerRef.current !== null) {
      clearTimeout(timerRef.current);
    }
    timerRef.current = setTimeout(() => {
      timerRef.current = null;
      callbackRef.current();
    }, delayMs);
  }, [delayMs]);
}

function roundCoordinate(value: number): number {
  return Number(value.toFixed(COORDINATE_DECIMALS));
}

// Which of a campaign's maps this browser last looked at — device-local,
// same idiom as useMapViewport's per-map camera position.
function selectedMapStorageKey(campaignId: string): string {
  return `campaignos:selectedMap:${campaignId}`;
}

// Storage can throw (blocked by a privacy mode, or full). Remembering the map
// is a convenience, so a failure must not take the window down with it.
function readSelectedMap(campaignId: string): string | null {
  try {
    return localStorage.getItem(selectedMapStorageKey(campaignId));
  } catch {
    return null;
  }
}

function writeSelectedMap(campaignId: string, id: string | null): void {
  try {
    if (id) {
      localStorage.setItem(selectedMapStorageKey(campaignId), id);
    } else {
      localStorage.removeItem(selectedMapStorageKey(campaignId));
    }
  } catch {
    // The choice just won't outlive this window.
  }
}

// Fetches and renders a campaign's markers/territories on top of KAN-50's
// MapCanvas, plus (for campaign writers) the create/edit forms for each —
// the data-fetching layer KAN-51 adds on top of the presentational canvas.
// A campaign can have several maps (switcher below); everything else here
// operates on whichever one is currently selected.
function isNotFoundError(error: CombinedError | undefined): boolean {
  return (
    error?.graphQLErrors.some(
      (graphQLError) => graphQLError.extensions?.code === "NOT_FOUND",
    ) ?? false
  );
}

export function MapsWindow() {
  const { campaignId, isWriter } = useCampaignContext();

  // Kept for the member list the sync-view target picker offers and the
  // campaign name the export/import modal shows — the role itself now comes
  // from CampaignContext.
  const [{ data: campaignData }] = useQuery({
    query: CampaignDocument,
    variables: { id: campaignId },
  });
  const [
    { data: mapsData, fetching: mapsFetching, error: mapsError },
    reexecuteMaps,
  ] = useAllMaps({ campaignId });

  const maps: MapRow[] = useMemo(() => mapsData?.maps ?? [], [mapsData]);

  const [selectedMapId, setSelectedMapId] = useState<string | null>(() =>
    readSelectedMap(campaignId),
  );
  // In an effect because the reconciliation below selects during render.
  useEffect(() => {
    writeSelectedMap(campaignId, selectedMapId);
  }, [campaignId, selectedMapId]);

  // Reconciles the selection against whatever maps actually exist: falls
  // back to the first map when nothing was saved yet, or when a saved id no
  // longer exists (its map was deleted, possibly from another tab/device);
  // clears the selection outright once the campaign has no maps left. Done
  // during render rather than in a useEffect, so this settles in the same
  // render pass instead of triggering an extra one — safe unconditionally
  // (not just on a change) because each branch is itself a no-op once the
  // selection already satisfies it.
  if (mapsData) {
    if (maps.length === 0) {
      if (selectedMapId !== null) {
        setSelectedMapId(null);
      }
    } else if (
      !selectedMapId ||
      !maps.some((map) => map.id === selectedMapId)
    ) {
      setSelectedMapId(maps[0].id);
    }
  }

  const selectedMap = maps.find((map) => map.id === selectedMapId) ?? null;

  // Rows are tagged with the map they were fetched for. urql keeps the
  // previous variables' result while the next map's rows load, so without
  // this the old map's pins drew on the new canvas for a moment — on a
  // switch between a geographic and an image map, lat/lng plotted as pixels.
  // A row with no mapId (older fixtures) is taken as belonging.
  const onSelectedMap = useCallback(
    (row: { mapId?: string | null }) =>
      row.mapId == null || row.mapId === selectedMapId,
    [selectedMapId],
  );

  // Features are read only for a map the list actually contains. A saved
  // selection can name a map this viewer can no longer see (hidden since,
  // or deleted), and asking for its features would only fetch a NOT_FOUND.
  const featureMapId = selectedMap?.id ?? "";
  const [
    { data: markersData, fetching: markersFetching, error: markersError },
    reexecuteMarkers,
  ] = useAllMarkers({
    campaignId,
    mapId: featureMapId,
    pause: !selectedMap,
  });
  const [
    {
      data: territoriesData,
      fetching: territoriesFetching,
      error: territoriesError,
    },
    reexecuteTerritories,
  ] = useAllTerritories({
    campaignId,
    mapId: featureMapId,
    pause: !selectedMap,
  });

  const [deleteMarkerState, deleteMarker] = useMutation(DeleteMarkerDocument);
  const [updateMarkerState, updateMarkerMutation] =
    useMutation(UpdateMarkerDocument);
  const [updateTerritoryState, updateTerritoryMutation] = useMutation(
    UpdateTerritoryDocument,
  );
  const [uploadMapImageState, uploadMapImage] = useMutation(
    UploadMapImageDocument,
  );
  const [removeMapImageState, removeMapImage] = useMutation(
    RemoveMapImageDocument,
  );
  const [forceSyncViewportState, forceSyncViewport] = useMutation(
    ForceSyncViewportDocument,
  );
  const [uploadValidationError, setUploadValidationError] = useState<
    string | null
  >(null);
  // The live camera of *this* client's own map — fed by MapCanvas's
  // onViewportChange (KAN-130) and, for a Storyteller, what a "sync view"
  // broadcast actually sends.
  // Tagged with the map it was reported on: a camera only means anything on
  // its own map, and a stale one from the previous map used to lend its zoom
  // to a "show me on the map" jump onto a different CRS (2^13 magnification
  // on an image map, the whole world on a geographic one) — and then get
  // saved as that map's remembered view.
  const [liveView, setLiveView] = useState<{
    mapId: string;
    viewport: MapViewport;
  } | null>(null);
  const liveViewport =
    liveView && liveView.mapId === selectedMapId ? liveView.viewport : null;
  // Last center/zoom this browser left this specific map at (KAN-134),
  // restored on open so the map doesn't snap back to DEFAULT_CENTER/
  // DEFAULT_ZOOM every time the window is closed and reopened.
  const viewportSpace = selectedMap?.imageUrl
    ? `image:${selectedMap.imageUrl}:${selectedMap.imageWidth ?? 0}x${selectedMap.imageHeight ?? 0}`
    : "tiles";
  const {
    savedViewport,
    recordViewport,
    viewportKey: savedViewportKey,
  } = useMapViewport(campaignId, selectedMapId ?? "", viewportSpace);
  const [broadcastTarget, setBroadcastTarget] =
    useState<BroadcastTarget>(ALL_PLAYERS_TARGET);
  // The map the last viewport sync was sent for, so the confirmation goes
  // when another map is on screen.
  const [syncedMapId, setSyncedMapId] = useState<string | null>(null);
  const [drawMode, setDrawMode] = useState<MapDrawMode>("none");
  // A half-drawn ring or a reshape in progress: closing or minimizing the
  // window (whose content unmounts) would throw it away, so the chrome asks.
  const [authoringInProgress, setAuthoringInProgress] = useState(false);
  useWindowUnsavedChanges(authoringInProgress);
  // The territory currently being reshaped (KAN-161/163), or null. Mutually
  // exclusive with drawMode — entering one forces the other off.
  const [reshapeTerritoryId, setReshapeTerritoryId] = useState<string | null>(
    null,
  );
  // Both tools are about the map they were armed on. Whatever switches the
  // map — a tab, a sync, a "show me" — leaves them armed otherwise: a
  // half-drawn ring finished on the next map with the first map's points, or
  // a reshape whose territory isn't on this map, which hid its Save/Cancel
  // bar while still locking popups and both draw buttons.
  const [toolsMapId, setToolsMapId] = useState(selectedMapId);
  if (toolsMapId !== selectedMapId) {
    setToolsMapId(selectedMapId);
    setDrawMode("none");
    setReshapeTerritoryId(null);
  }
  // View mode by default: during play the map is read, not authored, and
  // clicking a territory shouldn't drop you into its edit form.
  const [editing, setEditing] = useState(false);
  // Mounted only while open, so its export/import mutations never run (and
  // never need mocking) unless a writer actually opens it.
  const [exportImportOpen, setExportImportOpen] = useState(false);
  // What was drawn doesn't make a placement unique — the same spot clicked
  // twice rounds to the same coordinates — so a counter guarantees each open
  // create form gets its own window instead of replacing the previous one.
  // Shared across markers and territories; it only has to vary.
  const placementCountRef = useRef(0);
  // Triggered from a row inside the overflow menu rather than a Button, so
  // this uses the hook directly instead of FilePickerButton.
  const mapImagePicker = useFilePicker({
    accept: ACCEPTED_IMAGE_TYPES,
    onFileSelected: handleFileSelected,
  });

  const openEntityWindow = useOpenEntityWindow(campaignId);

  const { openAddEditWindow: openMarkerWindow } = useAddEditWindow({
    idPrefix: "marker-form",
    width: 380,
    height: 460,
  });
  const { openAddEditWindow: openTerritoryWindow } = useAddEditWindow({
    idPrefix: "territory-form",
    width: 420,
    height: 560,
  });
  const { openAddEditWindow: openMapWindow } = useAddEditWindow({
    idPrefix: "map-form",
    width: 360,
    height: 260,
  });

  const members = campaignData?.campaign?.members ?? [];
  const markers: MarkerRow[] = useMemo(
    () => (markersData?.markers ?? []).filter(onSelectedMap),
    [markersData, onSelectedMap],
  );
  const territories: TerritoryRow[] = useMemo(
    () => (territoriesData?.territories ?? []).filter(onSelectedMap),
    [territoriesData, onSelectedMap],
  );

  // A reshape whose territory has gone (another writer deleted it) would
  // otherwise stay armed with nothing to save or cancel.
  if (
    reshapeTerritoryId &&
    territoriesData &&
    !territoriesFetching &&
    !territories.some((t) => t.id === reshapeTerritoryId)
  ) {
    setReshapeTerritoryId(null);
  }

  // Territories the map can't draw. Stored before the server checked shapes
  // (or written by anything that skipped the check), they are left off the
  // canvas — Leaflet throws mid-render on them, and the throw took the whole
  // window down for every member on that map — and listed below it instead,
  // so they can still be opened and fixed or deleted.
  const { mapTerritories, undrawableTerritories } = useMemo(() => {
    const shapes: MapTerritoryShape[] = [];
    const undrawable: TerritoryRow[] = [];
    for (const territory of territories) {
      let geometry: Record<string, unknown>;
      try {
        geometry = JSON.parse(territory.geometry) as Record<string, unknown>;
      } catch {
        undrawable.push(territory);
        continue;
      }
      if (!isDrawableTerritoryGeometry(geometry)) {
        undrawable.push(territory);
        continue;
      }
      shapes.push({
        id: territory.id,
        name: territory.name,
        type: territory.type,
        description: territory.description,
        entity: territory.entity,
        visibility: territory.visibility,
        geometry,
      });
    }
    return { mapTerritories: shapes, undrawableTerritories: undrawable };
  }, [territories]);
  // Memoized — MapCanvas is memo()'d, and a fresh object here on every
  // render (even when the underlying image hasn't changed) would defeat
  // that.
  const imageOverlay = useMemo(
    () =>
      selectedMap?.imageUrl
        ? {
            url: resolveUploadUrl(selectedMap.imageUrl),
            width: selectedMap.imageWidth ?? 0,
            height: selectedMap.imageHeight ?? 0,
          }
        : null,
    [selectedMap],
  );

  // A Storyteller's synced view, received by ForceSyncViewportListener (which
  // stays mounted when this window's content doesn't) and handed over through
  // MapFocusContext. Read as "the latest request, and whether this window has
  // acted on it yet" — the same shape as the focus request below.
  const {
    request: focusRequest,
    handledRequestId,
    markHandled,
    sync: syncRequest,
    handledSyncId,
    markSyncHandled,
  } = useMapFocus();

  // The most recent outside request to move the camera — a sync or a "show
  // me on the map" — and a nonce naming it. Whichever came LAST wins; the
  // sync used to win forever, so after one sync every later "show me" only
  // switched maps and never centred. The nonce is what lets the same spot
  // be jumped to twice (MapCanvas's viewportKey). Cleared by a manual map
  // switch, which is the reader choosing their own view.
  const [externalJump, setExternalJump] = useState<{
    source: "sync" | "focus";
    nonce: number;
  } | null>(null);

  // A jump's center is in the coordinate space of the map as it was when the
  // jump arrived — degrees on the tile map, pixels on an image. Uploading,
  // replacing or removing that map's image changes the space (and remounts
  // MapCanvas, whose fresh viewport applier has never seen this jump's
  // nonce), so a jump still held here would be re-applied as a pixel offset
  // read as degrees or the other way round. The same map in a new space
  // drops it; a different map is what a sync or "show me" switches to, so
  // that is left alone. Only compared once the map is actually listed:
  // before that the space reads as "tiles" for a map that may well have an
  // image, and the jump that just switched to it would be thrown away.
  const [jumpSpace, setJumpSpace] = useState<{
    mapId: string;
    space: string;
  } | null>(null);
  if (
    selectedMap &&
    (jumpSpace?.mapId !== selectedMap.id || jumpSpace.space !== viewportSpace)
  ) {
    if (jumpSpace?.mapId === selectedMap.id && externalJump) {
      setExternalJump(null);
    }
    setJumpSpace({ mapId: selectedMap.id, space: viewportSpace });
  }

  // Seeded from the context, not from undefined: this content unmounts when
  // the window is minimized or closed, and a fresh "nothing handled yet"
  // would replay the session's last sync on every remount.
  const [lastHandledSyncId, setLastHandledSyncId] = useState<string | null>(
    () => handledSyncId,
  );
  // A sync can name a map this client hasn't listed yet (the Storyteller made
  // it a moment ago). Re-read the list once before giving up, rather than
  // letting the selection fall back to the first map and losing the jump.
  const [syncRefetchedFor, setSyncRefetchedFor] = useState<string | null>(null);
  const pendingSync =
    syncRequest && syncRequest.requestId !== lastHandledSyncId
      ? syncRequest
      : null;
  if (pendingSync && mapsData) {
    const known = maps.some((map) => map.id === pendingSync.mapId);
    if (known) {
      setLastHandledSyncId(pendingSync.requestId);
      setExternalJump((prev) => ({
        source: "sync",
        nonce: (prev?.nonce ?? 0) + 1,
      }));
      if (pendingSync.mapId !== selectedMapId) {
        setSelectedMapId(pendingSync.mapId);
      }
    } else if (syncRefetchedFor !== pendingSync.requestId) {
      setSyncRefetchedFor(pendingSync.requestId);
    } else if (!mapsFetching) {
      // Re-read and still unknown: deleted, or not this client's to see.
      setLastHandledSyncId(pendingSync.requestId);
    }
  }
  useEffect(() => {
    if (syncRefetchedFor) {
      reexecuteMaps({ requestPolicy: "network-only" });
    }
  }, [syncRefetchedFor, reexecuteMaps]);
  useEffect(() => {
    if (lastHandledSyncId && lastHandledSyncId !== handledSyncId) {
      markSyncHandled(lastHandledSyncId);
    }
  }, [lastHandledSyncId, handledSyncId, markSyncHandled]);

  // Only counts on the map it was about — applied anywhere else it lands one
  // map's coordinates on another's CRS.
  const inboundViewport: MapViewport | null =
    syncRequest &&
    syncRequest.requestId === lastHandledSyncId &&
    syncRequest.mapId === selectedMapId
      ? syncRequest.viewport
      : null;

  // "Show me on the map" (KAN-227): mirrors the forceSyncViewport handling
  // above, minus the network hop — focus() is a same-browser, window-to-
  // window request (MapFocusContext), not a server broadcast. Switch to the
  // target map first, during render and gated on the request's own identity
  // so this fires once per click rather than re-firing on every render
  // after the user manually switches away from a focused map.
  // Seeded from the context, not from undefined: this content unmounts when
  // the window is minimized or closed, and a fresh "nothing handled yet"
  // replayed the session's last request on every remount.
  const [lastHandledFocusRequestId, setLastHandledFocusRequestId] = useState<
    string | null
  >(() => handledRequestId);
  if (focusRequest && focusRequest.requestId !== lastHandledFocusRequestId) {
    setLastHandledFocusRequestId(focusRequest.requestId);
    setExternalJump((prev) => ({
      source: "focus",
      nonce: (prev?.nonce ?? 0) + 1,
    }));
    if (focusRequest.mapId !== selectedMapId) {
      setSelectedMapId(focusRequest.mapId);
    }
  }

  useEffect(() => {
    if (
      lastHandledFocusRequestId &&
      lastHandledFocusRequestId !== handledRequestId
    ) {
      markHandled(lastHandledFocusRequestId);
    }
  }, [lastHandledFocusRequestId, handledRequestId, markHandled]);

  // Only meaningful once selectedMapId has actually caught up to the
  // request (same render-settling `inboundViewport` above relies on) —
  // applying it against the wrong map's canvas would centre on a coordinate
  // that map's own geometry doesn't share. Keeps whatever zoom this client
  // was already at rather than picking a new one: a fixed number would be
  // wrong for a custom (CRS.Simple) map's own much smaller zoom range, and
  // "centred" is what KAN-227 asked for, not "zoomed to a specific level".
  // Falls through to savedViewport/the map's own default when neither is
  // known yet (e.g. the very first time this browser opens Maps) — the map
  // still switches to the right one, it just can't centre precisely without
  // a zoom to centre at.
  const focusedViewport: MapViewport | null =
    focusRequest &&
    focusRequest.mapId === selectedMapId &&
    (liveViewport ?? savedViewport)
      ? {
          center: focusRequest.position,
          zoom: (liveViewport ?? savedViewport)!.zoom,
        }
      : null;

  // Which feature MapCanvas should visibly indicate, so a reader's eye lands
  // on the actual pin/shape rather than merely somewhere near it. Persists
  // until the next focus request (or a manual switch off this map) rather
  // than auto-expiring on a timer — there's no other UI here to dismiss it
  // with, and a highlight that vanished on its own while still being read
  // would be worse than one that outstays its welcome.
  const focusedFeature =
    focusRequest && focusRequest.mapId === selectedMapId
      ? { kind: focusRequest.kind, id: focusRequest.featureId }
      : null;

  const jumpViewport =
    externalJump?.source === "sync"
      ? inboundViewport
      : externalJump?.source === "focus"
        ? focusedViewport
        : null;

  async function handleSyncViewport() {
    if (!selectedMapId || !liveViewport) {
      return;
    }
    setSyncedMapId(null);
    const result = await forceSyncViewport({
      input: {
        campaignId,
        mapId: selectedMapId,
        center: liveViewport.center,
        zoom: liveViewport.zoom,
        target: broadcastTarget,
      },
    });
    if (result.data?.forceSyncViewport) {
      setSyncedMapId(selectedMapId);
    }
  }

  // Fires on every settled pan/zoom (KAN-130's MapViewportWatcher) — recorded
  // alongside liveViewport so the *next* open of this window restores here,
  // not just the "sync view to players" broadcast. useCallback so this
  // firing doesn't itself hand memo()'d MapCanvas a new prop reference.
  //
  // This also fires — and records — after a programmatic jump applies
  // (forceSyncViewport's inboundViewport, or KAN-227's focusedViewport):
  // Leaflet's moveend doesn't distinguish "the user panned" from "we just
  // called setView", so wherever a jump lands becomes the new remembered
  // spot for this map, the same as any other navigation. That's a
  // deliberate choice, not an oversight — it's exactly what already happens
  // for forceSyncViewport, and it's always undoable by panning away; the
  // alternative (silently refusing to remember where "show me" or a sync
  // left you) would be a worse surprise on the *next* open.
  const handleViewportChange = useCallback(
    (next: MapViewport) => {
      if (selectedMapId) {
        setLiveView({ mapId: selectedMapId, viewport: next });
      }
      recordViewport(next);
    },
    [recordViewport, selectedMapId],
  );

  const handleEditingChange = useCallback((next: boolean) => {
    setEditing(next);
    if (!next) {
      // Leaving edit mode with a tool still armed would leave the map in a
      // crosshair state with no visible way to cancel.
      setDrawMode("none");
    }
  }, []);

  const handleOpenEntity = useCallback(
    (entity: MapLinkedEntity) => {
      openEntityWindow({
        id: entity.id,
        name: entity.name,
        type: entity.type,
        category: entity.category as never,
        description: entity.description,
        image: entity.image,
        color: entity.color,
        visibility: entity.visibility as never,
        hiddenFromGraph: entity.hiddenFromGraph,
      });
    },
    [openEntityWindow],
  );

  const refetch = useCallback(() => {
    // Reexecuting ignores `pause`, and with no map there is nothing to ask for.
    if (!featureMapId) return;
    reexecuteMarkers({ requestPolicy: "network-only" });
    reexecuteTerritories({ requestPolicy: "network-only" });
  }, [featureMapId, reexecuteMarkers, reexecuteTerritories]);

  // Everything drawn on a map arrives as a MAP change — a pin dropped, a
  // territory redrawn, the map itself renamed — so all three reads go
  // together. Distinct from forceSyncViewport above, which moves *this
  // viewer's* camera; this only keeps what is drawn on the map correct.
  //
  // Split in two: the map list is cheap and any MAP change may touch it (a
  // new map, a rename, an image), while the features are a full paginated
  // read and only worth doing for the map on screen — a change's id is the
  // map it happened on (null, which can't be ruled out, still refetches).
  // Both are debounced, so an import of N rows costs one re-read, not 3N.
  const refetchMapsList = useDebouncedCallback(
    useCallback(
      () => reexecuteMaps({ requestPolicy: "network-only" }),
      [reexecuteMaps],
    ),
    LIVE_REFRESH_DEBOUNCE_MS,
  );
  const refetchFeatures = useDebouncedCallback(
    refetch,
    LIVE_REFRESH_DEBOUNCE_MS,
  );
  useLiveRefresh(["MAP"], refetchMapsList);

  // A NOT_FOUND for the selected map's features means the map went away for
  // this viewer between the list and the feature read — hidden, or deleted.
  // That is not a failure to show: the list re-read below drops the map and
  // moves the selection, so the window waits for that instead of flashing
  // "Couldn't load the map" over the canvas.
  const featureNotFound =
    isNotFoundError(markersError) || isNotFoundError(territoriesError);
  const featureError = featureNotFound
    ? undefined
    : (markersError ?? territoriesError);
  useEffect(() => {
    if (featureNotFound) {
      refetchMapsList();
    }
  }, [featureNotFound, refetchMapsList]);
  useLiveRefresh(["MAP"], refetchFeatures, { id: selectedMapId ?? undefined });
  // A pin or territory draws its linked entity's name, colour and link, so an
  // entity revealed, hidden, renamed, recoloured or deleted changes what this
  // map shows without any MAP change being sent. Entity changes carry no map
  // id, so any one re-reads the selected map's features (debounced above).
  useLiveRefresh(["ENTITY"], refetchFeatures);

  // Markers and territories store bare numbers whose meaning depends on the
  // map: lat/lng on the geographic tiles, pixel offsets on an image. Adding,
  // replacing or removing the image re-reads every one of them, so a map
  // that already has features asks first.
  const [pendingImageChange, setPendingImageChange] = useState<
    "upload" | "remove" | null
  >(null);
  const mapHasFeatures = markers.length > 0 || territories.length > 0;

  function requestImageUpload() {
    if (mapHasFeatures) {
      setPendingImageChange("upload");
      return;
    }
    mapImagePicker.open();
  }

  function requestImageRemoval() {
    if (mapHasFeatures) {
      setPendingImageChange("remove");
      return;
    }
    void handleRemoveMapImage();
  }

  function confirmImageChange() {
    const change = pendingImageChange;
    setPendingImageChange(null);
    if (change === "upload") {
      mapImagePicker.open();
    } else if (change === "remove") {
      void handleRemoveMapImage();
    }
  }

  async function handleFileSelected(file: File) {
    if (!selectedMapId) {
      return;
    }
    setUploadValidationError(null);
    if (file.size > MAX_IMAGE_UPLOAD_BYTES) {
      setUploadValidationError(OVERSIZE_IMAGE_MESSAGE);
      return;
    }
    const result = await uploadMapImage({ mapId: selectedMapId, file });
    if (result.data?.uploadMapImage) {
      reexecuteMaps({ requestPolicy: "network-only" });
    }
  }

  async function handleRemoveMapImage() {
    if (!selectedMapId) {
      return;
    }
    const result = await removeMapImage({ mapId: selectedMapId });
    if (result.data?.removeMapImage) {
      reexecuteMaps({ requestPolicy: "network-only" });
    }
  }

  const openCreateMapWindow = useCallback(() => {
    openMapWindow<MapRow>({ mode: "create" }, "New Map", (close) => (
      <MapFormWindow
        campaignId={campaignId}
        mode={{ mode: "create" }}
        onSaved={() => reexecuteMaps({ requestPolicy: "network-only" })}
        onDeleted={() => reexecuteMaps({ requestPolicy: "network-only" })}
        onClose={close}
      />
    ));
  }, [campaignId, openMapWindow, reexecuteMaps]);

  const openManageMapWindow = useCallback(() => {
    if (!selectedMap) {
      return;
    }
    openMapWindow<MapRow>(
      { mode: "edit", item: selectedMap },
      `Manage: ${selectedMap.name}`,
      (close) => (
        <MapFormWindow
          campaignId={campaignId}
          mode={{ mode: "edit", item: selectedMap }}
          onSaved={() => reexecuteMaps({ requestPolicy: "network-only" })}
          onDeleted={() => {
            setSelectedMapId(null);
            reexecuteMaps({ requestPolicy: "network-only" });
          }}
          onClose={close}
        />
      ),
    );
  }, [campaignId, selectedMap, openMapWindow, reexecuteMaps]);

  const openCreateMarkerWindow = useCallback(
    (position?: MapPosition) => {
      if (!selectedMapId) {
        return;
      }
      // Leaflet reports full float precision; six decimals is ~0.1m of
      // geographic accuracy and still sub-pixel on a custom map image, so it
      // reads as a coordinate rather than a wall of digits in the form.
      const initial = position
        ? {
            lat: roundCoordinate(position.lat),
            lng: roundCoordinate(position.lng),
          }
        : undefined;
      // Two placements in a row must not land on the same window id, or the
      // second silently replaces the first along with anything typed into
      // it. The coordinates are in the id for readability; the counter is
      // what actually makes it unique when the same spot is clicked twice.
      const key = initial
        ? `${++placementCountRef.current}@${initial.lat},${initial.lng}`
        : undefined;

      openMarkerWindow<MarkerRow>(
        { mode: "create", initial, key },
        "New Marker",
        (close) => (
          <MarkerFormWindow
            campaignId={campaignId}
            mapId={selectedMapId}
            mapVisibility={selectedMap?.visibility}
            mode={{ mode: "create", initial }}
            onSaved={refetch}
            onClose={close}
          />
        ),
      );
    },
    [
      campaignId,
      selectedMapId,
      selectedMap?.visibility,
      openMarkerWindow,
      refetch,
    ],
  );

  // Placing a point is a one-shot gesture: disarm first so a stray second
  // click doesn't open a second form behind the one just opened.
  const handlePlaceMarker = useCallback(
    (position: MapPosition) => {
      setDrawMode("none");
      openCreateMarkerWindow(position);
    },
    [openCreateMarkerWindow],
  );

  const openEditMarkerWindow = useCallback(
    (marker: MapMarkerPoint) => {
      if (!selectedMapId) {
        return;
      }
      const row = markers.find((m) => m.id === marker.id);
      if (!row) {
        return;
      }
      openMarkerWindow<MarkerRow>(
        { mode: "edit", item: row },
        `Edit: ${row.name}`,
        (close) => (
          <MarkerFormWindow
            campaignId={campaignId}
            mapId={selectedMapId}
            mapVisibility={selectedMap?.visibility}
            mode={{ mode: "edit", item: row }}
            onSaved={refetch}
            onClose={close}
          />
        ),
      );
    },
    [
      campaignId,
      selectedMapId,
      selectedMap?.visibility,
      markers,
      openMarkerWindow,
      refetch,
    ],
  );

  const handleDeleteMarker = useCallback(
    async (marker: MapMarkerPoint) => {
      const result = await deleteMarker({ id: marker.id });
      if (result.data?.deleteMarker) {
        refetch();
      }
    },
    [deleteMarker, refetch],
  );

  const handleMoveMarker = useCallback(
    async (marker: MapMarkerPoint, position: MapPosition) => {
      const result = await updateMarkerMutation({
        input: {
          id: marker.id,
          lat: roundCoordinate(position.lat),
          lng: roundCoordinate(position.lng),
        },
      });
      if (result.data?.updateMarker) {
        refetch();
        return true;
      }
      return false;
    },
    [updateMarkerMutation, refetch],
  );

  const openCreateTerritoryWindow = useCallback(
    (geometry?: Record<string, unknown>) => {
      if (!selectedMapId) {
        return;
      }
      // Geometry crosses the wire — and lives in the form field — as a JSON
      // string, not an object; MapsWindow does the inverse parse when
      // reading territories back for the canvas.
      const initial = geometry
        ? // Compact, not pretty-printed: the API bounds the raw string,
          // and indentation alone pushed a detailed hand-drawn shape over
          // the cap long before the geometry itself was too large.
          { geometry: JSON.stringify(geometry) }
        : undefined;
      const key = initial ? `${++placementCountRef.current}` : undefined;

      openTerritoryWindow<TerritoryRow>(
        { mode: "create", initial, key },
        "New Territory",
        (close) => (
          <TerritoryFormWindow
            campaignId={campaignId}
            mapId={selectedMapId}
            mapVisibility={selectedMap?.visibility}
            mode={{ mode: "create", initial }}
            onSaved={refetch}
            onClose={close}
          />
        ),
      );
    },
    [
      campaignId,
      selectedMapId,
      selectedMap?.visibility,
      openTerritoryWindow,
      refetch,
    ],
  );

  // Finishing a shape is a one-shot gesture, same as placing a marker.
  const handleCompleteTerritory = useCallback(
    (geometry: Record<string, unknown>) => {
      setDrawMode("none");
      openCreateTerritoryWindow(geometry);
    },
    [openCreateTerritoryWindow],
  );

  // Accepts anything with an id — both MapTerritoryShape (the map popup's
  // "Edit shape") and TerritoryRow (the form's "Edit shape on map") satisfy
  // this structurally, so one handler serves both entry points.
  const openReshapeMode = useCallback((territory: { id: string }) => {
    setReshapeTerritoryId(territory.id);
    // Reshaping and drawing can't be active at once.
    setDrawMode("none");
  }, []);

  const handleReshapeSave = useCallback(
    async (id: string, geometry: Record<string, unknown>) => {
      const result = await updateTerritoryMutation({
        input: { id, geometry: JSON.stringify(geometry) },
      });
      // Leaves reshape mode only once the shape is saved: on a failure the
      // edited points stay on the map to retry, instead of being thrown away.
      if (result.data?.updateTerritory) {
        setReshapeTerritoryId(null);
        refetch();
      }
    },
    [updateTerritoryMutation, refetch],
  );

  const handleReshapeCancel = useCallback(() => {
    setReshapeTerritoryId(null);
  }, []);

  const openEditTerritoryWindow = useCallback(
    (territory: MapTerritoryShape) => {
      if (!selectedMapId) {
        return;
      }
      const row = territories.find((t) => t.id === territory.id);
      if (!row) {
        return;
      }
      openTerritoryWindow<TerritoryRow>(
        { mode: "edit", item: row },
        `Edit: ${row.name}`,
        (close) => (
          <TerritoryFormWindow
            campaignId={campaignId}
            mapId={selectedMapId}
            mapVisibility={selectedMap?.visibility}
            mode={{ mode: "edit", item: row }}
            onSaved={refetch}
            onClose={close}
            onEditShape={openReshapeMode}
          />
        ),
      );
    },
    [
      campaignId,
      selectedMapId,
      selectedMap?.visibility,
      territories,
      openTerritoryWindow,
      refetch,
      openReshapeMode,
    ],
  );

  const fetching = mapsFetching || markersFetching || territoriesFetching;
  // The title bar's refresh re-reads the list too: with no map held (the list
  // itself failed) there are no features to ask for, and it did nothing.
  const refreshAll = useCallback(() => {
    reexecuteMaps({ requestPolicy: "network-only" });
    refetch();
  }, [reexecuteMaps, refetch]);
  useWindowChromeSync(fetching, refreshAll);

  // Only the very first load blocks. Saving a marker triggers a network-only
  // refetch, and unmounting the canvas for that would rebuild the Leaflet map
  // from scratch — throwing away wherever the user had panned and zoomed to.
  const mapsLoaded = Boolean(mapsData);
  const actionError = useLatestError(
    uploadValidationError ?? undefined,
    formatGraphQLError(uploadMapImageState.error),
    formatGraphQLError(deleteMarkerState.error),
    formatGraphQLError(removeMapImageState.error),
    formatGraphQLError(forceSyncViewportState.error),
    formatGraphQLError(updateMarkerState.error),
    formatGraphQLError(updateTerritoryState.error),
  );

  const loaded =
    mapsLoaded &&
    (maps.length === 0 || Boolean(markersData && territoriesData));
  const gate = windowQueryGate({
    fetching: fetching && !loaded,
    // A failed re-read leaves the map on screen (reported below) rather than
    // unmounting the canvas and whatever is being drawn on it.
    error: loaded ? undefined : (mapsError ?? featureError),
    loaded: Boolean(loaded),
    noun: "map",
    errorNoun: "the map",
  });
  if (gate) {
    return gate;
  }

  if (mapsLoaded && maps.length === 0) {
    return (
      <div className={styles.wrap}>
        <EmptyState
          variant="panel"
          className={styles.emptyState}
          title="This campaign has no maps yet."
          action={
            isWriter ? (
              <Button type="button" onClick={openCreateMapWindow}>
                <Icon icon={Plus} size={15} aria-hidden="true" />
                Create your first map
              </Button>
            ) : null
          }
        />
      </div>
    );
  }

  return (
    <div className={styles.wrap}>
      {featureError ? (
        <FormError>
          Couldn&apos;t refresh the map. It may be out of date.
        </FormError>
      ) : null}
      <div className={styles.mapTabs}>
        {maps.map((map) => (
          <Button
            key={map.id}
            type="button"
            variant="tab"
            aria-pressed={map.id === selectedMapId}
            onClick={() => {
              setExternalJump(null);
              setSelectedMapId(map.id);
            }}
          >
            {map.name}
            {isHiddenFromPlayers(map.visibility) ? (
              <Badge
                size="sm"
                variant="warning"
                title="Players and observers can't see this map"
              >
                {STORYTELLER_ONLY_LABEL}
              </Badge>
            ) : null}
          </Button>
        ))}
        {isWriter ? (
          <>
            <IconButton
              icon={Plus}
              label="New Map"
              onClick={openCreateMapWindow}
            />
            {selectedMap ? (
              <IconButton
                icon={Settings}
                label="Manage this map"
                onClick={openManageMapWindow}
              />
            ) : null}
          </>
        ) : null}
      </div>
      <div className={styles.canvas}>
        <MapCanvas
          markers={markers}
          territories={mapTerritories}
          imageOverlay={imageOverlay}
          markerActionPending={deleteMarkerState.fetching}
          drawMode={drawMode}
          editing={editing}
          onEditingChange={isWriter ? handleEditingChange : undefined}
          onOpenEntity={handleOpenEntity}
          onDrawModeChange={isWriter ? setDrawMode : undefined}
          onPlaceMarker={isWriter ? handlePlaceMarker : undefined}
          onCompleteTerritory={isWriter ? handleCompleteTerritory : undefined}
          onEditMarker={openEditMarkerWindow}
          onDeleteMarker={handleDeleteMarker}
          onMoveMarker={isWriter ? handleMoveMarker : undefined}
          onTerritoryClick={
            isWriter && editing ? openEditTerritoryWindow : undefined
          }
          reshapeTerritoryId={reshapeTerritoryId}
          onReshapeTerritory={isWriter && editing ? openReshapeMode : undefined}
          onReshapeSave={handleReshapeSave}
          onReshapeCancel={handleReshapeCancel}
          onViewportChange={handleViewportChange}
          initialViewport={savedViewport}
          initialViewportKey={savedViewportKey}
          viewport={jumpViewport}
          viewportKey={jumpViewport ? externalJump?.nonce : undefined}
          focusedFeature={focusedFeature}
          onAuthoringChange={setAuthoringInProgress}
          reshapeSaving={updateTerritoryState.fetching}
        />
      </div>
      {undrawableTerritories.length > 0 ? (
        <div className={styles.undrawable} role="alert">
          <p>
            {undrawableTerritories.length === 1
              ? "One territory on this map has a shape that can't be drawn"
              : `${undrawableTerritories.length} territories on this map have shapes that can't be drawn`}
            , so {undrawableTerritories.length === 1 ? "it is" : "they are"}{" "}
            left off the map.
          </p>
          <ul>
            {undrawableTerritories.map((territory) => (
              <li key={territory.id}>
                <span>{territory.name}</span>
                {isWriter ? (
                  <Button
                    type="button"
                    variant="text"
                    onClick={() =>
                      openEditTerritoryWindow({
                        id: territory.id,
                      } as MapTerritoryShape)
                    }
                  >
                    Fix or delete
                  </Button>
                ) : null}
              </li>
            ))}
          </ul>
        </div>
      ) : null}
      {pendingImageChange ? (
        <Modal open onClose={() => setPendingImageChange(null)}>
          <h2>
            {pendingImageChange === "remove"
              ? "Remove map image?"
              : selectedMap?.imageUrl
                ? "Replace map image?"
                : "Add a map image?"}
          </h2>
          <p>
            This map already has markers or territories. Their positions are
            stored as plain numbers —{" "}
            {selectedMap?.imageUrl
              ? "pixel offsets on the current image"
              : "latitude and longitude on the world map"}{" "}
            — and{" "}
            {pendingImageChange === "remove"
              ? "without the image they will be read as latitude and longitude"
              : selectedMap?.imageUrl
                ? "on an image of a different size they will land in different places"
                : "on an image they will be read as pixel offsets"}
            . Nothing is moved for you.
          </p>
          <FormActions>
            <Button
              type="button"
              variant="secondary"
              onClick={() => setPendingImageChange(null)}
            >
              Cancel
            </Button>
            <Button type="button" onClick={confirmImageChange}>
              {pendingImageChange === "remove"
                ? "Remove image"
                : "Choose image"}
            </Button>
          </FormActions>
        </Modal>
      ) : null}
      {isWriter ? (
        <div className={styles.actions}>
          {/* The form-based way in, on every map: it is also the only one
              a keyboard or screen-reader user has, since placing on the
              canvas takes a pointer. */}
          {editing ? (
            <>
              <Button type="button" onClick={() => openCreateMarkerWindow()}>
                <Icon icon={MapPin} size={15} aria-hidden="true" />
                Add Marker
              </Button>
              <Button
                type="button"
                variant="secondary"
                onClick={() => openCreateTerritoryWindow()}
              >
                <Icon icon={LandPlot} size={15} aria-hidden="true" />
                Add Territory
              </Button>
            </>
          ) : null}
          <input {...mapImagePicker.inputProps} />
          {/* Export/import is a single icon button rather than a row of
              controls, to keep this already-busy bar from getting more
              crowded. Geo-only (KAN-136): a custom map image's markers and
              territories are in pixel coordinates specific to that image, so
              a portable file export wouldn't mean anything on another map. */}
          {!selectedMap?.imageUrl ? (
            <IconButton
              icon={FileJson}
              label="Export or import map data"
              onClick={() => setExportImportOpen(true)}
            />
          ) : null}
          {/* Last in the row — the conventional spot for a catch-all "more
              actions" trigger. Opens upward: this row sits at the bottom of
              the window body, and the body scrolls (overflow: auto), so a
              downward-opening panel would render past the visible area. */}
          <OverflowMenu label="More map actions" placement="up">
            {(close) => (
              <>
                <OverflowMenuItem
                  icon={ImagePlus}
                  disabled={uploadMapImageState.fetching}
                  onClick={() => {
                    close();
                    requestImageUpload();
                  }}
                >
                  {selectedMap?.imageUrl
                    ? "Replace Map Image"
                    : "Upload Map Image"}
                </OverflowMenuItem>
                {selectedMap?.imageUrl ? (
                  <OverflowMenuItem
                    icon={Trash2}
                    disabled={removeMapImageState.fetching}
                    onClick={() => {
                      close();
                      requestImageRemoval();
                    }}
                  >
                    Remove Map Image
                  </OverflowMenuItem>
                ) : null}
                <hr />
                <div className={styles.syncField}>
                  <span className={styles.syncFieldLabel}>
                    Sync view target
                  </span>
                  <BroadcastTargetPicker
                    id="viewport-sync-target"
                    aria-label="Sync view target"
                    members={members}
                    value={broadcastTarget}
                    onChange={setBroadcastTarget}
                    disabled={forceSyncViewportState.fetching}
                  />
                </div>
                {isHiddenFromPlayers(selectedMap?.visibility) ? (
                  <p className={styles.syncHint}>
                    This map is Storyteller only. Make it public before syncing
                    it to players.
                  </p>
                ) : null}
                <OverflowMenuItem
                  icon={Radio}
                  disabled={
                    !liveViewport ||
                    forceSyncViewportState.fetching ||
                    isHiddenFromPlayers(selectedMap?.visibility)
                  }
                  onClick={() => {
                    close();
                    handleSyncViewport();
                  }}
                >
                  Sync view to players
                </OverflowMenuItem>
              </>
            )}
          </OverflowMenu>
          {/* Rendered outside the overflow panel — the panel closes on
              click, but this feedback (from the click just made inside it)
              still needs to be visible afterward. */}
          {syncedMapId !== null && syncedMapId === selectedMapId ? (
            <span className={styles.syncSuccess}>Viewport synced.</span>
          ) : null}
          {actionError ? <FormError>{actionError}</FormError> : null}
        </div>
      ) : null}
      {exportImportOpen && selectedMapId ? (
        <MapExportImportModal
          campaignId={campaignId}
          mapId={selectedMapId}
          campaignName={campaignData?.campaign?.name ?? "Map"}
          mapName={selectedMap?.name}
          markers={markers}
          territories={territories}
          onClose={() => setExportImportOpen(false)}
          onImported={refetch}
        />
      ) : null}
    </div>
  );
}
