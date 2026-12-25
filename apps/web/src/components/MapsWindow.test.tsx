import { failQuery } from "../lib/failQueryStub";
import { act, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { useState } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { useMutation, useQuery, useSubscription } from "urql";

import { MapsWindow } from "./MapsWindow";
import { useDesktopWindows } from "../lib/DesktopWindowsContext";
import { useOpenEntityWindow } from "../hooks/useOpenEntityWindow";
import { MapFocusContext, useMapFocusState } from "../lib/MapFocusContext";
import type { MapFocusApi } from "../lib/MapFocusContext";
import { WindowChromeContext } from "../lib/WindowChromeContext";
import { LiveUpdatesContext } from "../lib/LiveUpdatesContext";
import type { LiveUpdatesValue } from "../lib/LiveUpdatesContext";
import {
  CampaignDocument,
  CreateMarkerDocument,
  CreateTerritoryDocument,
  DeleteMarkerDocument,
  ForceSyncViewportDocument,
  EntitiesDocument,
  MapsDocument,
  MarkersDocument,
  MeDocument,
  RemoveMapImageDocument,
  TerritoriesDocument,
  UpdateMarkerDocument,
  UpdateTerritoryDocument,
  UploadMapImageDocument,
} from "../gql/graphql";
import type { MapsQuery } from "../gql/graphql";
import type { MapCanvasProps } from "./MapCanvas";
import { createDesktopWindowsStub } from "../lib/desktopWindowsStub";

// MapCanvas has its own dedicated tests (real Leaflet rendering); here we
// only need to verify MapsWindow wires data/callbacks into it correctly, so
// stub it with buttons that expose each prop directly.
vi.mock("./MapCanvas", () => ({
  MapCanvas: (props: MapCanvasProps) => (
    <div data-testid="map-canvas">
      {props.imageOverlay ? (
        <span data-testid="image-overlay-url">{props.imageOverlay.url}</span>
      ) : null}
      {(props.markers ?? []).map((marker) => (
        <div key={marker.id}>
          <span>{marker.name}</span>
          <button
            disabled={props.markerActionPending}
            onClick={() => props.onEditMarker?.(marker)}
          >
            Edit marker {marker.name}
          </button>
          <button
            disabled={props.markerActionPending}
            onClick={() => props.onDeleteMarker?.(marker)}
          >
            Delete marker {marker.name}
          </button>
          {props.onMoveMarker ? (
            <button
              onClick={() =>
                props.onMoveMarker?.(marker, { lat: 12.5, lng: -7.25 })
              }
            >
              Move marker {marker.name}
            </button>
          ) : null}
        </div>
      ))}
      {(props.territories ?? []).map((territory) => (
        <div key={territory.id}>
          <button onClick={() => props.onTerritoryClick?.(territory)}>
            Territory {territory.name}
          </button>
          {props.onReshapeTerritory ? (
            <button onClick={() => props.onReshapeTerritory?.(territory)}>
              Reshape {territory.name}
            </button>
          ) : null}
        </div>
      ))}
      <span data-testid="draw-mode">{props.drawMode}</span>
      {props.onAuthoringChange ? (
        <button onClick={() => props.onAuthoringChange?.(true)}>
          Start authoring
        </button>
      ) : null}
      <span data-testid="reshape-territory-id">
        {props.reshapeTerritoryId ?? ""}
      </span>
      {props.onReshapeSave ? (
        <button
          onClick={() =>
            props.onReshapeSave?.("territory-1", {
              type: "Polygon",
              coordinates: [
                [
                  [0, 0],
                  [1, 0],
                  [1, 1],
                  [0, 0],
                ],
              ],
            })
          }
        >
          Save reshape
        </button>
      ) : null}
      {props.onReshapeCancel ? (
        <button onClick={() => props.onReshapeCancel?.()}>
          Cancel reshape
        </button>
      ) : null}
      <span data-testid="editing">{String(props.editing)}</span>
      {props.onEditingChange ? (
        <button onClick={() => props.onEditingChange?.(!props.editing)}>
          {props.editing ? "Done editing" : "Edit map"}
        </button>
      ) : null}
      {props.onDrawModeChange ? (
        <button onClick={() => props.onDrawModeChange?.("marker")}>
          Arm marker mode
        </button>
      ) : null}
      {props.onPlaceMarker ? (
        <button
          onClick={() =>
            props.onPlaceMarker?.({ lat: 51.5051234567, lng: -0.0901234567 })
          }
        >
          Place marker
        </button>
      ) : null}
      {props.onCompleteTerritory ? (
        <button
          onClick={() =>
            props.onCompleteTerritory?.({
              type: "Polygon",
              coordinates: [
                [
                  [0, 0],
                  [1, 0],
                  [1, 1],
                  [0, 0],
                ],
              ],
            })
          }
        >
          Complete territory
        </button>
      ) : null}
      {props.onViewportChange ? (
        <button
          onClick={() =>
            props.onViewportChange?.({
              center: { lat: 10.5, lng: 20.25 },
              zoom: 7,
            })
          }
        >
          Report viewport
        </button>
      ) : null}
      <span data-testid="applied-viewport">
        {props.viewport ? JSON.stringify(props.viewport) : ""}
      </span>
      <span data-testid="focused-feature">
        {props.focusedFeature ? JSON.stringify(props.focusedFeature) : ""}
      </span>
      {props.onOpenEntity && props.markers?.[0]?.entity ? (
        <button onClick={() => props.onOpenEntity?.(props.markers![0].entity!)}>
          Open linked entity
        </button>
      ) : null}
    </div>
  ),
}));

vi.mock("../hooks/useOpenEntityWindow", () => ({
  useOpenEntityWindow: vi.fn(),
}));

vi.mock("urql", async (importOriginal) => {
  const actual = await importOriginal<typeof import("urql")>();
  return {
    ...actual,
    useMutation: vi.fn(),
    useQuery: vi.fn(),
    useSubscription: vi.fn(),
  };
});

vi.mock("react-router-dom", async (importOriginal) => {
  const actual = await importOriginal<typeof import("react-router-dom")>();
  return { ...actual, useParams: () => ({ id: "camp-1" }) };
});

vi.mock("../lib/DesktopWindowsContext", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("../lib/DesktopWindowsContext")>();
  return { ...actual, useDesktopWindows: vi.fn() };
});

const CURRENT_USER_ID = "user-1";

const ownerMembers = [
  {
    userId: CURRENT_USER_ID,
    role: "OWNER",
    user: { id: CURRENT_USER_ID, displayName: "owner" },
  },
];

const playerMembers = [
  {
    userId: CURRENT_USER_ID,
    role: "PLAYER",
    user: { id: CURRENT_USER_ID, displayName: "player" },
  },
];

// A writer (Storyteller) alongside a couple of PLAYER/OBSERVER members —
// what the broadcast-target picker's dropdown should offer.
const ownerWithPlayersMembers = [
  ...ownerMembers,
  {
    userId: "user-2",
    role: "PLAYER",
    user: { id: "user-2", displayName: "player-two" },
  },
  {
    userId: "user-3",
    role: "OBSERVER",
    user: { id: "user-3", displayName: "observer" },
  },
];

const markers = [
  { id: "marker-1", name: "Old Mill", lat: 1, lng: 2, description: null },
];

const territories = [
  {
    id: "territory-1",
    name: "Thornwood",
    type: "region",
    geometry: JSON.stringify({
      type: "Polygon",
      coordinates: [
        [
          [0, 0],
          [1, 0],
          [1, 1],
          [0, 0],
        ],
      ],
    }),
    description: null,
  },
];

type MapRowFixture = MapsQuery["maps"][number];

// Manual-coordinate entry ("Add Marker"/"Add Territory") only appears on
// a custom map image, so tests that exercise it have to set one.
const imageMapRow: MapRowFixture = {
  id: "map-1",
  campaignId: "camp-1",
  name: "Main Map",
  imageUrl: "/uploads/camp-1/map.png",
  imageFileName: "map.png",
  imageWidth: 2000,
  imageHeight: 1500,
  visibility: "PUBLIC",
};

const defaultMapRow: MapRowFixture = {
  id: "map-1",
  campaignId: "camp-1",
  name: "Main Map",
  imageUrl: null,
  imageFileName: null,
  imageWidth: null,
  imageHeight: null,
  visibility: "PUBLIC",
};

function setupMocks({
  members = ownerMembers,
  markerList = markers,
  territoryList = territories,
  mapList = [defaultMapRow] as MapRowFixture[],
  deleteMarker = vi.fn().mockResolvedValue({ data: { deleteMarker: true } }),
  updateMarker = vi
    .fn()
    .mockResolvedValue({ data: { updateMarker: { id: "marker-1" } } }),
  updateTerritory = vi
    .fn()
    .mockResolvedValue({ data: { updateTerritory: { id: "territory-1" } } }),
  uploadMapImage = vi
    .fn()
    .mockResolvedValue({ data: { uploadMapImage: { id: "map-1" } } }),
  removeMapImage = vi
    .fn()
    .mockResolvedValue({ data: { removeMapImage: { id: "map-1" } } }),
  forceSyncViewport = vi
    .fn()
    .mockResolvedValue({ data: { forceSyncViewport: true } }),
  reexecuteMarkers = vi.fn(),
  reexecuteTerritories = vi.fn(),
  reexecuteMaps = vi.fn(),
  deleteMarkerFetching = false,
  deleteMarkerError = undefined as { graphQLErrors: unknown[] } | undefined,
  removeMapImageFetching = false,
  removeMapImageError = undefined as { graphQLErrors: unknown[] } | undefined,
  forceSyncViewportFetching = false,
  forceSyncViewportError = undefined as
    { graphQLErrors: unknown[] } | undefined,
  markersFetching = false,
  markersLoaded = true,
  markersError = undefined as { graphQLErrors: unknown[] } | undefined,
  syncEvent = undefined as
    | {
        campaignId: string;
        mapId: string;
        center: { lat: number; lng: number };
        zoom: number;
        broadcasterId: string;
      }
    | undefined,
} = {}) {
  vi.mocked(useQuery).mockImplementation(((args: { query: unknown }) => {
    if (args.query === MeDocument) {
      return [
        {
          data: { me: { id: CURRENT_USER_ID, email: "member" } },
          fetching: false,
          stale: false,
        },
        vi.fn(),
      ];
    }

    if (args.query === CampaignDocument) {
      return [
        {
          data: { campaign: { id: "camp-1", name: "Campaign", members } },
          fetching: false,
          stale: false,
        },
        vi.fn(),
      ];
    }

    if (args.query === MapsDocument) {
      return [
        { data: { maps: mapList }, fetching: false, stale: false },
        reexecuteMaps,
      ];
    }

    if (args.query === MarkersDocument) {
      return [
        {
          data: markersLoaded ? { markers: markerList } : undefined,
          fetching: markersFetching,
          error: markersError,
          stale: false,
        },
        reexecuteMarkers,
      ];
    }

    if (args.query === TerritoriesDocument) {
      return [
        {
          data: { territories: territoryList },
          fetching: false,
          stale: false,
        },
        reexecuteTerritories,
      ];
    }

    // The export/import modal's, to restore entity links.
    if (args.query === EntitiesDocument) {
      return [
        { data: { entities: [] }, fetching: false, stale: false },
        vi.fn(),
      ];
    }

    throw new Error("Unexpected query in test");
  }) as never);

  vi.mocked(useMutation).mockImplementation(((document: unknown) => {
    if (document === DeleteMarkerDocument) {
      return [
        {
          fetching: deleteMarkerFetching,
          error: deleteMarkerError,
          stale: false,
        },
        deleteMarker,
      ];
    }

    if (document === UpdateMarkerDocument) {
      return [
        { fetching: false, error: undefined, stale: false },
        updateMarker,
      ];
    }

    if (document === UpdateTerritoryDocument) {
      return [
        { fetching: false, error: undefined, stale: false },
        updateTerritory,
      ];
    }

    if (document === UploadMapImageDocument) {
      return [
        { fetching: false, error: undefined, stale: false },
        uploadMapImage,
      ];
    }

    if (document === RemoveMapImageDocument) {
      return [
        {
          fetching: removeMapImageFetching,
          error: removeMapImageError,
          stale: false,
        },
        removeMapImage,
      ];
    }

    if (document === ForceSyncViewportDocument) {
      return [
        {
          fetching: forceSyncViewportFetching,
          error: forceSyncViewportError,
          stale: false,
        },
        forceSyncViewport,
      ];
    }

    // Only exercised once the export/import modal (KAN-136) is opened.
    if (document === CreateMarkerDocument) {
      return [
        { fetching: false, error: undefined, stale: false },
        vi.fn().mockResolvedValue({ data: { createMarker: { id: "m" } } }),
      ];
    }

    if (document === CreateTerritoryDocument) {
      return [
        { fetching: false, error: undefined, stale: false },
        vi.fn().mockResolvedValue({ data: { createTerritory: { id: "t" } } }),
      ];
    }

    throw new Error("Unexpected mutation in test");
  }) as never);

  // Computed once per setupMocks() call rather than inside the
  // mockImplementation closure below: a real urql `useSubscription` only
  // hands back a new `data` object reference when a genuinely new message
  // arrives, not on every unrelated re-render. Rebuilding the wrapper object
  // on every invocation would make MapsWindow's `useEffect(..., [syncEventData])`
  // see a "new" value on every render and loop forever.
  // The sync now arrives through MapFocusContext (ForceSyncViewportListener
  // owns the subscription); renderWindow hands this event over as one.
  currentSyncEvent = syncEvent ?? null;
  vi.mocked(useSubscription).mockImplementation((() => {
    throw new Error("Unexpected subscription in test");
  }) as never);

  return {
    deleteMarker,
    updateMarker,
    updateTerritory,
    uploadMapImage,
    removeMapImage,
    forceSyncViewport,
    reexecuteMarkers,
    reexecuteTerritories,
    reexecuteMaps,
  };
}

function setupDesktopWindows() {
  const openWindow = vi.fn();
  vi.mocked(useDesktopWindows).mockReturnValue(
    createDesktopWindowsStub({ openWindow }),
  );
  return { openWindow };
}

let currentSyncEvent: {
  mapId: string;
  center: { lat: number; lng: number };
  zoom: number;
} | null = null;

function renderWindow({
  focusRequest = null,
  handledRequestId = null,
  markHandled = vi.fn(),
}: {
  handledRequestId?: string | null;
  markHandled?: (requestId: string) => void;
  focusRequest?: {
    mapId: string;
    kind: "marker" | "territory";
    featureId: string;
    position: { lat: number; lng: number };
    requestId: string;
  } | null;
} = {}) {
  const chromeApi = {
    setLoading: vi.fn(),
    setOnRefresh: vi.fn(),
    setTitleBarAction: vi.fn(),
    setHasUnsavedChanges: vi.fn(),
  };
  const tree = () => (
    <MapFocusContext.Provider
      value={{
        request: focusRequest,
        focus: vi.fn(),
        handledRequestId,
        markHandled,
        sync: currentSyncEvent
          ? {
              mapId: currentSyncEvent.mapId,
              viewport: {
                center: currentSyncEvent.center,
                zoom: currentSyncEvent.zoom,
              },
              requestId: "sync-1",
            }
          : null,
        pushSync: vi.fn(),
        handledSyncId: null,
        markSyncHandled: vi.fn(),
      }}
    >
      <WindowChromeContext.Provider value={chromeApi}>
        <MemoryRouter>
          <MapsWindow />
        </MemoryRouter>
      </WindowChromeContext.Provider>
    </MapFocusContext.Provider>
  );
  const result = render(tree());
  // Re-renders with whatever setupMocks last installed — how a test swaps
  // the map list (an image uploaded or removed) under a mounted window.
  return Object.assign(chromeApi, {
    rerenderWindow: () => result.rerender(tree()),
  });
}

// The real focus channel, with the Maps window mountable and unmountable —
// minimizing or closing a window unmounts its content, which is what the
// remount tests below need.
function renderWithRealFocus() {
  const chromeApi = {
    setLoading: vi.fn(),
    setOnRefresh: vi.fn(),
    setTitleBarAction: vi.fn(),
    setHasUnsavedChanges: vi.fn(),
  };
  const handle: { focus: MapFocusApi["focus"] | null } = { focus: null };
  let setMounted: (mounted: boolean) => void = () => {};
  function Harness() {
    const api = useMapFocusState();
    const [mounted, setMountedState] = useState(true);
    handle.focus = api.focus;
    setMounted = setMountedState;
    return (
      <MapFocusContext.Provider value={api}>
        <WindowChromeContext.Provider value={chromeApi}>
          <MemoryRouter>{mounted ? <MapsWindow /> : null}</MemoryRouter>
        </WindowChromeContext.Provider>
      </MapFocusContext.Provider>
    );
  }
  render(<Harness />);
  return {
    focus: (request: Parameters<MapFocusApi["focus"]>[0]) =>
      act(() => handle.focus!(request)),
    remount: () => {
      act(() => setMounted(false));
      act(() => setMounted(true));
    },
  };
}

// Upload/Replace/Remove Map Image and Sync view to players now live behind
// the "More map actions" overflow trigger instead of sitting directly in the
// action row.
async function openMapActionsMenu(user: ReturnType<typeof userEvent.setup>) {
  await user.click(screen.getByRole("button", { name: "More map actions" }));
}

describe("MapsWindow", () => {
  // The map switcher's selection persists to localStorage, keyed by
  // campaignId (which every test here shares: "camp-1") — without a reset,
  // one test's selection could leak into the next.
  beforeEach(() => {
    localStorage.clear();
  });

  it("renders the map canvas with markers and territories", () => {
    setupMocks();
    setupDesktopWindows();
    renderWindow();

    expect(screen.getByTestId("map-canvas")).toBeInTheDocument();
    expect(screen.getByText("Old Mill")).toBeInTheDocument();
    expect(screen.getByText("Territory Thornwood")).toBeInTheDocument();
  });

  it("shows Add Marker/Add Territory controls for an Owner on an image map", async () => {
    setupMocks({ mapList: [imageMapRow] });
    setupDesktopWindows();
    const user = userEvent.setup();
    renderWindow();

    // Edit affordances are opt-in now — enter edit mode first.
    await user.click(screen.getByRole("button", { name: "Edit map" }));

    expect(
      screen.getByRole("button", { name: "Add Marker" }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Add Territory" }),
    ).toBeInTheDocument();
  });

  it("keeps the canvas mounted while refetching so the viewport survives", () => {
    // A save triggers a network-only refetch with data already in hand.
    // Swapping in a loading placeholder here would unmount Leaflet and
    // rebuild the map at its default center/zoom, losing wherever the user
    // had panned to.
    setupMocks({ markersFetching: true });
    setupDesktopWindows();
    renderWindow();

    expect(screen.getByTestId("map-canvas")).toBeInTheDocument();
    expect(screen.queryByText("Loading map…")).not.toBeInTheDocument();
  });

  it("doesn't flash an error when the selected map has just gone missing", () => {
    const reexecuteMaps = vi.fn();
    setupMocks({
      reexecuteMaps,
      markersLoaded: false,
      markersError: {
        graphQLErrors: [
          { message: "Map not found.", extensions: { code: "NOT_FOUND" } },
        ],
      },
    });
    renderWindow();

    expect(
      screen.queryByText(/couldn.t load the map/i),
    ).not.toBeInTheDocument();
  });

  it("still reports a real failure to load the map's features", () => {
    setupMocks({
      markersLoaded: false,
      markersError: {
        graphQLErrors: [
          { message: "Database down.", extensions: { code: "INTERNAL" } },
        ],
      },
    });
    renderWindow();

    expect(screen.getByText("Database down.")).toBeInTheDocument();
  });

  it("blocks on the very first load, before any data has arrived", () => {
    setupMocks({ markersFetching: true, markersLoaded: false });
    setupDesktopWindows();
    renderWindow();

    expect(screen.getByText("Loading map…")).toBeInTheDocument();
  });

  it("offers form-based creation on the geographic tile layer too", async () => {
    setupMocks();
    setupDesktopWindows();
    const user = userEvent.setup();
    renderWindow();

    // Not shown until editing, the same as on an image map.
    expect(
      screen.queryByRole("button", { name: "Add Marker" }),
    ).not.toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Edit map" }));
    // The keyboard path in: placing on the canvas takes a pointer.
    expect(
      screen.getByRole("button", { name: "Add Marker" }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Add Territory" }),
    ).toBeInTheDocument();
    await openMapActionsMenu(user);
    expect(
      screen.getByRole("menuitem", { name: "Upload Map Image" }),
    ).toBeInTheDocument();
  });

  it("hides write controls for a Player (read-only)", () => {
    setupMocks({ members: playerMembers, mapList: [imageMapRow] });
    setupDesktopWindows();
    renderWindow();

    expect(
      screen.queryByRole("button", { name: "Add Marker" }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Add Territory" }),
    ).not.toBeInTheDocument();
  });

  it("opens a create marker window when + Add Marker is clicked", async () => {
    setupMocks({ mapList: [imageMapRow] });
    const { openWindow } = setupDesktopWindows();
    const user = userEvent.setup();
    renderWindow();

    // Edit affordances are opt-in now — enter edit mode first.
    await user.click(screen.getByRole("button", { name: "Edit map" }));

    await user.click(screen.getByRole("button", { name: "Add Marker" }));

    expect(openWindow).toHaveBeenCalledWith(
      expect.objectContaining({ id: "marker-form:new", title: "New Marker" }),
    );
  });

  it("gives the canvas draw-mode control for a writer", () => {
    setupMocks();
    setupDesktopWindows();
    renderWindow();

    expect(
      screen.getByRole("button", { name: "Arm marker mode" }),
    ).toBeInTheDocument();
  });

  it("withholds draw-mode control from a Player (read-only)", () => {
    setupMocks({ members: playerMembers });
    setupDesktopWindows();
    renderWindow();

    expect(
      screen.queryByRole("button", { name: "Arm marker mode" }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Place marker" }),
    ).not.toBeInTheDocument();
  });

  it("tracks the armed draw mode and disarms it once a marker is placed", async () => {
    setupMocks();
    const { openWindow } = setupDesktopWindows();
    const user = userEvent.setup();
    renderWindow();

    expect(screen.getByTestId("draw-mode")).toHaveTextContent("none");

    await user.click(screen.getByRole("button", { name: "Arm marker mode" }));
    expect(screen.getByTestId("draw-mode")).toHaveTextContent("marker");

    await user.click(screen.getByRole("button", { name: "Place marker" }));

    expect(screen.getByTestId("draw-mode")).toHaveTextContent("none");
    expect(openWindow).toHaveBeenCalledWith(
      expect.objectContaining({
        id: "marker-form:new:1@51.505123,-0.090123",
        title: "New Marker",
      }),
    );
  });

  it("gives each placement its own window even when the same spot is clicked twice", async () => {
    setupMocks();
    const { openWindow } = setupDesktopWindows();
    const user = userEvent.setup();
    renderWindow();

    const place = screen.getByRole("button", { name: "Place marker" });
    await user.click(place);
    await user.click(place);

    // Identical coordinates both times — without the counter these would
    // collide and the second form would replace the first, discarding
    // whatever had been typed into it.
    const ids = openWindow.mock.calls.map(
      (call) => (call[0] as { id: string }).id,
    );
    expect(ids).toEqual([
      "marker-form:new:1@51.505123,-0.090123",
      "marker-form:new:2@51.505123,-0.090123",
    ]);
  });

  it("seeds the create marker form with the clicked coordinates", async () => {
    setupMocks();
    const { openWindow } = setupDesktopWindows();
    const user = userEvent.setup();
    renderWindow();

    await user.click(screen.getByRole("button", { name: "Place marker" }));

    const request = openWindow.mock.calls[0][0] as {
      render: () => { props: { mode: { initial?: unknown } } };
    };
    expect(request.render().props.mode).toEqual({
      mode: "create",
      initial: { lat: 51.505123, lng: -0.090123 },
    });
  });

  it("seeds the create territory form with the drawn geometry as a JSON string", async () => {
    setupMocks();
    const { openWindow } = setupDesktopWindows();
    const user = userEvent.setup();
    renderWindow();

    await user.click(
      screen.getByRole("button", { name: "Complete territory" }),
    );

    expect(screen.getByTestId("draw-mode")).toHaveTextContent("none");
    const request = openWindow.mock.calls[0][0] as {
      id: string;
      render: () => { props: { mode: { initial?: { geometry: string } } } };
    };
    expect(request.id).toBe("territory-form:new:1");

    // The form field and the wire both carry geometry as a string, not an
    // object — round-tripping it must give back what was drawn.
    const geometry = request.render().props.mode.initial?.geometry;
    expect(JSON.parse(geometry!)).toEqual({
      type: "Polygon",
      coordinates: [
        [
          [0, 0],
          [1, 0],
          [1, 1],
          [0, 0],
        ],
      ],
    });
  });

  it("opens an unseeded create territory window from the + Add Territory button", async () => {
    setupMocks({ mapList: [imageMapRow] });
    const { openWindow } = setupDesktopWindows();
    const user = userEvent.setup();
    renderWindow();

    // Edit affordances are opt-in now — enter edit mode first.
    await user.click(screen.getByRole("button", { name: "Edit map" }));

    await user.click(screen.getByRole("button", { name: "Add Territory" }));

    expect(openWindow).toHaveBeenCalledWith(
      expect.objectContaining({ id: "territory-form:new" }),
    );
  });

  it("opens an unseeded create marker window from the + Add Marker button", async () => {
    setupMocks({ mapList: [imageMapRow] });
    const { openWindow } = setupDesktopWindows();
    const user = userEvent.setup();
    renderWindow();

    // Edit affordances are opt-in now — enter edit mode first.
    await user.click(screen.getByRole("button", { name: "Edit map" }));

    await user.click(screen.getByRole("button", { name: "Add Marker" }));

    // The click handler must not leak its MouseEvent into the position
    // parameter — the id stays unsuffixed and nothing is prefilled.
    expect(openWindow).toHaveBeenCalledWith(
      expect.objectContaining({ id: "marker-form:new" }),
    );
    const request = openWindow.mock.calls[0][0] as {
      render: () => { props: { mode: { initial?: unknown } } };
    };
    expect(request.render().props.mode).toEqual({
      mode: "create",
      initial: undefined,
    });
  });

  it("opens a create territory window when + Add Territory is clicked", async () => {
    setupMocks({ mapList: [imageMapRow] });
    const { openWindow } = setupDesktopWindows();
    const user = userEvent.setup();
    renderWindow();

    // Edit affordances are opt-in now — enter edit mode first.
    await user.click(screen.getByRole("button", { name: "Edit map" }));

    await user.click(screen.getByRole("button", { name: "Add Territory" }));

    expect(openWindow).toHaveBeenCalledWith(
      expect.objectContaining({
        id: "territory-form:new",
        title: "New Territory",
      }),
    );
  });

  it("opens an edit marker window when the marker's Edit callback fires", async () => {
    setupMocks();
    const { openWindow } = setupDesktopWindows();
    const user = userEvent.setup();
    renderWindow();

    await user.click(
      screen.getByRole("button", { name: "Edit marker Old Mill" }),
    );

    expect(openWindow).toHaveBeenCalledWith(
      expect.objectContaining({
        id: "marker-form:marker-1",
        title: "Edit: Old Mill",
      }),
    );
  });

  it("deletes a marker and refetches when the marker's Delete callback fires", async () => {
    const { deleteMarker, reexecuteMarkers, reexecuteTerritories } =
      setupMocks();
    setupDesktopWindows();
    const user = userEvent.setup();
    renderWindow();

    await user.click(
      screen.getByRole("button", { name: "Delete marker Old Mill" }),
    );

    expect(deleteMarker).toHaveBeenCalledWith({ id: "marker-1" });
    expect(reexecuteMarkers).toHaveBeenCalledWith({
      requestPolicy: "network-only",
    });
    expect(reexecuteTerritories).toHaveBeenCalledWith({
      requestPolicy: "network-only",
    });
  });

  it("passes the linked entity's image and color through when opening it from a marker", async () => {
    const openEntityWindow = vi.fn();
    vi.mocked(useOpenEntityWindow).mockReturnValue(openEntityWindow);
    setupMocks({
      markerList: [
        {
          id: "marker-1",
          name: "Old Mill",
          lat: 1,
          lng: 2,
          description: null,
          entity: {
            id: "e-1",
            name: "Riverwood",
            type: "City",
            category: "LOCATION",
            description: "A quiet town.",
            image: "/uploads/e-1/portrait.png",
            color: "#4287f5",
            visibility: "PUBLIC",
          },
        },
      ] as never,
    });
    setupDesktopWindows();
    const user = userEvent.setup();
    renderWindow();

    await user.click(
      screen.getByRole("button", { name: "Open linked entity" }),
    );

    expect(openEntityWindow).toHaveBeenCalledWith(
      expect.objectContaining({
        id: "e-1",
        image: "/uploads/e-1/portrait.png",
        color: "#4287f5",
        category: "LOCATION",
      }),
    );
  });

  it("opens an edit territory window when a territory is clicked (writer only)", async () => {
    setupMocks();
    const { openWindow } = setupDesktopWindows();
    const user = userEvent.setup();
    renderWindow();

    // Edit affordances are opt-in now — enter edit mode first.
    await user.click(screen.getByRole("button", { name: "Edit map" }));

    await user.click(
      screen.getByRole("button", { name: "Territory Thornwood" }),
    );

    expect(openWindow).toHaveBeenCalledWith(
      expect.objectContaining({
        id: "territory-form:territory-1",
        title: "Edit: Thornwood",
      }),
    );
  });

  describe("KAN-163 reshape wiring", () => {
    it("arms reshape mode for the clicked territory and disarms draw mode", async () => {
      setupMocks();
      setupDesktopWindows();
      const user = userEvent.setup();
      renderWindow();

      await user.click(screen.getByRole("button", { name: "Edit map" }));
      await user.click(screen.getByRole("button", { name: "Arm marker mode" }));
      expect(screen.getByTestId("draw-mode")).toHaveTextContent("marker");

      await user.click(
        screen.getByRole("button", { name: "Reshape Thornwood" }),
      );

      expect(screen.getByTestId("reshape-territory-id")).toHaveTextContent(
        "territory-1",
      );
      expect(screen.getByTestId("draw-mode")).toHaveTextContent("none");
    });

    it("saves a reshaped territory via updateTerritory and refetches", async () => {
      const { updateTerritory, reexecuteMarkers, reexecuteTerritories } =
        setupMocks();
      setupDesktopWindows();
      const user = userEvent.setup();
      renderWindow();

      await user.click(screen.getByRole("button", { name: "Edit map" }));
      await user.click(
        screen.getByRole("button", { name: "Reshape Thornwood" }),
      );
      await user.click(screen.getByRole("button", { name: "Save reshape" }));

      expect(updateTerritory).toHaveBeenCalledWith({
        input: {
          id: "territory-1",
          geometry: JSON.stringify({
            type: "Polygon",
            coordinates: [
              [
                [0, 0],
                [1, 0],
                [1, 1],
                [0, 0],
              ],
            ],
          }),
        },
      });
      expect(reexecuteMarkers).toHaveBeenCalledWith({
        requestPolicy: "network-only",
      });
      expect(reexecuteTerritories).toHaveBeenCalledWith({
        requestPolicy: "network-only",
      });
      expect(screen.getByTestId("reshape-territory-id")).toHaveTextContent("");
    });

    it("clears reshape mode without saving on cancel", async () => {
      const { updateTerritory } = setupMocks();
      setupDesktopWindows();
      const user = userEvent.setup();
      renderWindow();

      await user.click(screen.getByRole("button", { name: "Edit map" }));
      await user.click(
        screen.getByRole("button", { name: "Reshape Thornwood" }),
      );
      await user.click(screen.getByRole("button", { name: "Cancel reshape" }));

      expect(updateTerritory).not.toHaveBeenCalled();
      expect(screen.getByTestId("reshape-territory-id")).toHaveTextContent("");
    });

    it("withholds the reshape entry point for a Player (read-only)", () => {
      setupMocks({ members: playerMembers });
      setupDesktopWindows();
      renderWindow();

      expect(
        screen.queryByRole("button", { name: "Reshape Thornwood" }),
      ).not.toBeInTheDocument();
    });
  });

  it("keeps reshape mode when saving the shape fails", async () => {
    setupMocks({
      updateTerritory: vi.fn().mockResolvedValue({ data: undefined }),
    });
    setupDesktopWindows();
    const user = userEvent.setup();
    renderWindow();

    await user.click(screen.getByRole("button", { name: "Edit map" }));
    await user.click(screen.getByRole("button", { name: "Reshape Thornwood" }));
    await user.click(screen.getByRole("button", { name: "Save reshape" }));

    expect(screen.getByTestId("reshape-territory-id")).toHaveTextContent(
      "territory-1",
    );
  });

  it("guards closing the window while a shape is being drawn", async () => {
    setupMocks();
    setupDesktopWindows();
    const user = userEvent.setup();
    const chrome = renderWindow();

    await user.click(screen.getByRole("button", { name: "Start authoring" }));

    expect(chrome.setHasUnsavedChanges).toHaveBeenLastCalledWith(true);
  });

  describe("marker drag-to-move wiring", () => {
    it("moves a marker via updateMarker and refetches", async () => {
      const { updateMarker, reexecuteMarkers, reexecuteTerritories } =
        setupMocks();
      setupDesktopWindows();
      const user = userEvent.setup();
      renderWindow();

      await user.click(
        screen.getByRole("button", { name: "Move marker Old Mill" }),
      );

      expect(updateMarker).toHaveBeenCalledWith({
        input: { id: "marker-1", lat: 12.5, lng: -7.25 },
      });
      expect(reexecuteMarkers).toHaveBeenCalledWith({
        requestPolicy: "network-only",
      });
      expect(reexecuteTerritories).toHaveBeenCalledWith({
        requestPolicy: "network-only",
      });
    });

    it("withholds the move-marker wiring for a Player (read-only)", () => {
      setupMocks({ members: playerMembers });
      setupDesktopWindows();
      renderWindow();

      expect(
        screen.queryByRole("button", { name: "Move marker Old Mill" }),
      ).not.toBeInTheDocument();
    });
  });

  it("reports its loading state and a network-only refresh to the window chrome", () => {
    const { reexecuteMarkers, reexecuteTerritories } = setupMocks();
    setupDesktopWindows();
    const chromeApi = renderWindow();

    expect(chromeApi.setLoading).toHaveBeenCalledWith(false);
    const registered = chromeApi.setOnRefresh.mock.calls.at(-1)?.[0]() as
      (() => void) | undefined;
    registered?.();

    expect(reexecuteMarkers).toHaveBeenCalledWith({
      requestPolicy: "network-only",
    });
    expect(reexecuteTerritories).toHaveBeenCalledWith({
      requestPolicy: "network-only",
    });
  });

  it("shows Upload Map Image (no Remove) when the campaign has no map image", async () => {
    setupMocks();
    setupDesktopWindows();
    const user = userEvent.setup();
    renderWindow();
    await openMapActionsMenu(user);

    expect(
      screen.getByRole("menuitem", { name: "Upload Map Image" }),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole("menuitem", { name: "Remove Map Image" }),
    ).not.toBeInTheDocument();
    expect(screen.queryByTestId("image-overlay-url")).not.toBeInTheDocument();
  });

  it("shows Replace/Remove and passes the image overlay to MapCanvas when set", async () => {
    setupMocks({ mapList: [imageMapRow] });
    setupDesktopWindows();
    const user = userEvent.setup();
    renderWindow();
    await openMapActionsMenu(user);

    expect(
      screen.getByRole("menuitem", { name: "Replace Map Image" }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("menuitem", { name: "Remove Map Image" }),
    ).toBeInTheDocument();
    expect(screen.getByTestId("image-overlay-url")).toHaveTextContent(
      "/uploads/camp-1/map.png",
    );
  });

  it("hides upload controls for a Player (read-only)", () => {
    setupMocks({ members: playerMembers });
    setupDesktopWindows();
    renderWindow();

    expect(
      screen.queryByRole("menuitem", { name: "Upload Map Image" }),
    ).not.toBeInTheDocument();
  });

  describe("KAN-136 map data export/import", () => {
    it("shows the export/import trigger for a writer on the geographic tile layer", () => {
      setupMocks();
      setupDesktopWindows();
      renderWindow();

      expect(
        screen.getByRole("button", { name: "Export or import map data" }),
      ).toBeInTheDocument();
    });

    it("hides the export/import trigger on a campaign with a custom map image", () => {
      setupMocks({ mapList: [imageMapRow] });
      setupDesktopWindows();
      renderWindow();

      expect(
        screen.queryByRole("button", { name: "Export or import map data" }),
      ).not.toBeInTheDocument();
    });

    it("hides the export/import trigger for a Player (read-only)", () => {
      setupMocks({ members: playerMembers });
      setupDesktopWindows();
      renderWindow();

      expect(
        screen.queryByRole("button", { name: "Export or import map data" }),
      ).not.toBeInTheDocument();
    });

    it("opens the export/import modal from the trigger button", async () => {
      setupMocks();
      setupDesktopWindows();
      const user = userEvent.setup();
      renderWindow();

      await user.click(
        screen.getByRole("button", { name: "Export or import map data" }),
      );

      expect(
        screen.getByRole("heading", { name: "Export / import map data" }),
      ).toBeInTheDocument();
    });
  });

  it("uploads the selected file and refetches the map image", async () => {
    const { uploadMapImage, reexecuteMaps } = setupMocks();
    setupDesktopWindows();
    const user = userEvent.setup();
    renderWindow();

    const file = new File(["fake-bytes"], "fantasy-map.png", {
      type: "image/png",
    });
    const input = document.querySelector('input[type="file"]');
    expect(input).toBeTruthy();

    await user.upload(input as HTMLInputElement, file);

    expect(uploadMapImage).toHaveBeenCalledWith({
      mapId: "map-1",
      file,
    });
    expect(reexecuteMaps).toHaveBeenCalledWith({
      requestPolicy: "network-only",
    });
  });

  it("removes the map image and refetches when Remove Map Image is clicked", async () => {
    // An empty map: nothing on it to re-read, so no confirmation step.
    const { removeMapImage, reexecuteMaps } = setupMocks({
      mapList: [imageMapRow],
      markerList: [],
      territoryList: [],
    });
    setupDesktopWindows();
    const user = userEvent.setup();
    renderWindow();

    await openMapActionsMenu(user);
    await user.click(
      screen.getByRole("menuitem", { name: "Remove Map Image" }),
    );

    expect(removeMapImage).toHaveBeenCalledWith({ mapId: "map-1" });
    expect(reexecuteMaps).toHaveBeenCalledWith({
      requestPolicy: "network-only",
    });
  });

  it("asks before removing the image of a map that already has features", async () => {
    const { removeMapImage } = setupMocks({ mapList: [imageMapRow] });
    setupDesktopWindows();
    const user = userEvent.setup();
    renderWindow();

    await openMapActionsMenu(user);
    await user.click(
      screen.getByRole("menuitem", { name: "Remove Map Image" }),
    );

    // The pins are pixel offsets on this image; without it they'd be read
    // as latitude and longitude.
    expect(removeMapImage).not.toHaveBeenCalled();
    expect(
      screen.getByRole("heading", { name: "Remove map image?" }),
    ).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Cancel" }));
    expect(removeMapImage).not.toHaveBeenCalled();

    await openMapActionsMenu(user);
    await user.click(
      screen.getByRole("menuitem", { name: "Remove Map Image" }),
    );
    await user.click(screen.getByRole("button", { name: "Remove image" }));
    expect(removeMapImage).toHaveBeenCalledWith({ mapId: "map-1" });
  });

  it("asks before adding an image to a map that already has features", async () => {
    setupMocks();
    setupDesktopWindows();
    const user = userEvent.setup();
    renderWindow();
    const input = document.querySelector(
      'input[type="file"]',
    ) as HTMLInputElement;
    const pick = vi.spyOn(input, "click");

    await openMapActionsMenu(user);
    await user.click(
      screen.getByRole("menuitem", { name: "Upload Map Image" }),
    );

    expect(pick).not.toHaveBeenCalled();
    expect(
      screen.getByRole("heading", { name: "Add a map image?" }),
    ).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Choose image" }));
    expect(pick).toHaveBeenCalled();
  });

  it("rejects an oversized file client-side without calling uploadMapImage", async () => {
    const { uploadMapImage } = setupMocks();
    setupDesktopWindows();
    const user = userEvent.setup();
    renderWindow();

    const oversizedFile = new File(
      [new Uint8Array(6 * 1024 * 1024)],
      "huge-map.png",
      { type: "image/png" },
    );
    const input = document.querySelector('input[type="file"]');

    await user.upload(input as HTMLInputElement, oversizedFile);

    expect(
      screen.getByText("File size exceeds the maximum limit of 5MB."),
    ).toBeInTheDocument();
    expect(uploadMapImage).not.toHaveBeenCalled();
  });

  it("surfaces an error when deleting a marker fails, instead of failing silently", async () => {
    const { deleteMarker, reexecuteMarkers } = setupMocks({
      deleteMarker: vi.fn().mockResolvedValue({ data: undefined }),
      deleteMarkerError: {
        graphQLErrors: [{ message: "You are not allowed to do that." }],
      } as never,
    });
    setupDesktopWindows();
    const user = userEvent.setup();
    renderWindow();

    await user.click(
      screen.getByRole("button", { name: "Delete marker Old Mill" }),
    );

    expect(deleteMarker).toHaveBeenCalledWith({ id: "marker-1" });
    expect(
      screen.getByText("You are not allowed to do that."),
    ).toBeInTheDocument();
    expect(reexecuteMarkers).not.toHaveBeenCalled();
  });

  it("disables marker actions on the canvas while a delete is in flight", () => {
    setupMocks({ deleteMarkerFetching: true });
    setupDesktopWindows();
    renderWindow();

    expect(
      screen.getByRole("button", { name: "Delete marker Old Mill" }),
    ).toBeDisabled();
    expect(
      screen.getByRole("button", { name: "Edit marker Old Mill" }),
    ).toBeDisabled();
  });

  it("surfaces an error when removing the map image fails, instead of failing silently", async () => {
    const { removeMapImage, reexecuteMaps } = setupMocks({
      mapList: [imageMapRow],
      markerList: [],
      territoryList: [],
      removeMapImage: vi.fn().mockResolvedValue({ data: undefined }),
      removeMapImageError: {
        graphQLErrors: [{ message: "Map image not found." }],
      } as never,
    });
    setupDesktopWindows();
    const user = userEvent.setup();
    renderWindow();

    await openMapActionsMenu(user);
    await user.click(
      screen.getByRole("menuitem", { name: "Remove Map Image" }),
    );

    expect(removeMapImage).toHaveBeenCalledWith({ mapId: "map-1" });
    expect(screen.getByText("Map image not found.")).toBeInTheDocument();
    expect(reexecuteMaps).not.toHaveBeenCalled();
  });

  it("disables Remove Map Image while a removal is in flight", async () => {
    setupMocks({
      mapList: [imageMapRow],
      removeMapImageFetching: true,
    });
    setupDesktopWindows();
    const user = userEvent.setup();
    renderWindow();
    await openMapActionsMenu(user);

    expect(
      screen.getByRole("menuitem", { name: "Remove Map Image" }),
    ).toBeDisabled();
  });

  it("skips a territory with malformed geometry JSON instead of crashing", () => {
    setupMocks({
      territoryList: [
        ...territories,
        {
          id: "territory-bad",
          name: "Corrupted",
          type: "region",
          geometry: "{not-json",
          description: null,
        },
      ],
    });
    setupDesktopWindows();

    expect(() => renderWindow()).not.toThrow();
    expect(screen.getByText("Territory Thornwood")).toBeInTheDocument();
    expect(screen.queryByText("Territory Corrupted")).not.toBeInTheDocument();
  });

  describe("KAN-131 viewport sync", () => {
    it("hides the sync-to-players control for a Player (read-only)", () => {
      setupMocks({ members: playerMembers });
      setupDesktopWindows();
      renderWindow();

      expect(
        screen.queryByRole("menuitem", { name: "Sync view to players" }),
      ).not.toBeInTheDocument();
    });

    it("shows the sync-to-players control for a Storyteller-tier writer", async () => {
      setupMocks({ members: ownerWithPlayersMembers });
      setupDesktopWindows();
      const user = userEvent.setup();
      renderWindow();
      await openMapActionsMenu(user);

      expect(
        screen.getByRole("menuitem", { name: "Sync view to players" }),
      ).toBeInTheDocument();
    });

    it("badges a Storyteller-only map and won't sync it to players", async () => {
      setupMocks({
        members: ownerWithPlayersMembers,
        mapList: [{ ...defaultMapRow, visibility: "STORYTELLER" }],
      });
      setupDesktopWindows();
      const user = userEvent.setup();
      renderWindow();

      expect(
        screen.getByTitle("Players and observers can't see this map"),
      ).toHaveTextContent("Storyteller only");
      // A live viewport is reported, so only the visibility can be what
      // keeps the action disabled.
      await user.click(screen.getByRole("button", { name: "Report viewport" }));
      await openMapActionsMenu(user);
      expect(
        screen.getByRole("menuitem", { name: "Sync view to players" }),
      ).toBeDisabled();
      expect(
        screen.getByText(/Make it public before syncing it to players/),
      ).toBeInTheDocument();
    });

    it("disables the sync button until MapCanvas has reported a live viewport", async () => {
      setupMocks({ members: ownerWithPlayersMembers });
      setupDesktopWindows();
      const user = userEvent.setup();
      renderWindow();
      await openMapActionsMenu(user);

      expect(
        screen.getByRole("menuitem", { name: "Sync view to players" }),
      ).toBeDisabled();
    });

    it("sends forceSyncViewport with the live viewport and an 'all players' target by default", async () => {
      const { forceSyncViewport } = setupMocks({
        members: ownerWithPlayersMembers,
      });
      setupDesktopWindows();
      const user = userEvent.setup();
      renderWindow();

      // MapCanvas is stubbed — this button stands in for its real
      // onViewportChange firing on mount/pan/zoom (KAN-130).
      await user.click(screen.getByRole("button", { name: "Report viewport" }));
      await openMapActionsMenu(user);
      await user.click(
        screen.getByRole("menuitem", { name: "Sync view to players" }),
      );

      expect(forceSyncViewport).toHaveBeenCalledWith({
        input: {
          campaignId: "camp-1",
          mapId: "map-1",
          center: { lat: 10.5, lng: 20.25 },
          zoom: 7,
          target: { allPlayers: true, userIds: [] },
        },
      });
    });

    it("sends forceSyncViewport targeted at a single selected player", async () => {
      const { forceSyncViewport } = setupMocks({
        members: ownerWithPlayersMembers,
      });
      setupDesktopWindows();
      const user = userEvent.setup();
      renderWindow();

      await user.click(screen.getByRole("button", { name: "Report viewport" }));
      await openMapActionsMenu(user);
      const picker = screen.getByRole("combobox", {
        name: "Sync view target",
      });
      await user.click(picker);
      await user.click(screen.getByRole("option", { name: "player-two" }));
      await user.click(
        screen.getByRole("menuitem", { name: "Sync view to players" }),
      );

      expect(forceSyncViewport).toHaveBeenCalledWith({
        input: {
          campaignId: "camp-1",
          mapId: "map-1",
          center: { lat: 10.5, lng: 20.25 },
          zoom: 7,
          target: { allPlayers: false, userIds: ["user-2"] },
        },
      });
    });

    it("shows a success message once forceSyncViewport resolves", async () => {
      setupMocks({ members: ownerWithPlayersMembers });
      setupDesktopWindows();
      const user = userEvent.setup();
      renderWindow();

      await user.click(screen.getByRole("button", { name: "Report viewport" }));
      await openMapActionsMenu(user);
      await user.click(
        screen.getByRole("menuitem", { name: "Sync view to players" }),
      );

      expect(screen.getByText("Viewport synced.")).toBeInTheDocument();
    });

    it("drops the success message when another map is on screen", async () => {
      setupMocks({
        members: ownerWithPlayersMembers,
        mapList: [
          defaultMapRow,
          { ...defaultMapRow, id: "map-2", name: "Second" },
        ],
      });
      setupDesktopWindows();
      const user = userEvent.setup();
      renderWindow();

      await user.click(screen.getByRole("button", { name: "Report viewport" }));
      await openMapActionsMenu(user);
      await user.click(
        screen.getByRole("menuitem", { name: "Sync view to players" }),
      );
      expect(screen.getByText("Viewport synced.")).toBeInTheDocument();

      await user.click(screen.getByRole("button", { name: "Second" }));
      expect(screen.queryByText("Viewport synced.")).not.toBeInTheDocument();
    });

    it("surfaces an error when forceSyncViewport fails", async () => {
      setupMocks({
        members: ownerWithPlayersMembers,
        forceSyncViewport: vi.fn().mockResolvedValue({ data: undefined }),
        forceSyncViewportError: {
          graphQLErrors: [{ message: "You are not allowed to do that." }],
        } as never,
      });
      setupDesktopWindows();
      const user = userEvent.setup();
      renderWindow();

      await user.click(screen.getByRole("button", { name: "Report viewport" }));
      await openMapActionsMenu(user);
      await user.click(
        screen.getByRole("menuitem", { name: "Sync view to players" }),
      );

      expect(
        screen.getByText("You are not allowed to do that."),
      ).toBeInTheDocument();
    });

    it("applies an inbound forceSyncViewport subscription payload to MapCanvas's viewport prop, for any role", () => {
      setupMocks({
        members: playerMembers,
        syncEvent: {
          campaignId: "camp-1",
          mapId: "map-1",
          center: { lat: 33.3, lng: -12.1 },
          zoom: 9,
          broadcasterId: "user-1",
        },
      });
      setupDesktopWindows();
      renderWindow();

      expect(screen.getByTestId("applied-viewport")).toHaveTextContent(
        JSON.stringify({ center: { lat: 33.3, lng: -12.1 }, zoom: 9 }),
      );
    });

    it("does not push anything into MapCanvas's viewport prop when no sync event has arrived", () => {
      setupMocks({ members: playerMembers });
      setupDesktopWindows();
      renderWindow();

      expect(screen.getByTestId("applied-viewport")).toHaveTextContent("");
    });

    it("switches to the map an inbound sync event targets, even if it isn't the one currently selected", () => {
      setupMocks({
        members: playerMembers,
        mapList: [
          defaultMapRow,
          { ...imageMapRow, id: "map-2", name: "Dungeon" },
        ],
        syncEvent: {
          campaignId: "camp-1",
          mapId: "map-2",
          center: { lat: 1, lng: 2 },
          zoom: 5,
          broadcasterId: "user-1",
        },
      });
      setupDesktopWindows();
      renderWindow();

      expect(screen.getByRole("button", { name: "Dungeon" })).toHaveAttribute(
        "aria-pressed",
        "true",
      );
      expect(screen.getByTestId("applied-viewport")).toHaveTextContent(
        JSON.stringify({ center: { lat: 1, lng: 2 }, zoom: 5 }),
      );
    });
  });

  describe("a jump outliving its map's coordinate space", () => {
    const syncEvent = {
      campaignId: "camp-1",
      mapId: "map-1",
      center: { lat: 33.3, lng: -12.1 },
      zoom: 9,
      broadcasterId: "user-1",
    };

    it("drops a synced view once the map gains an image", () => {
      setupMocks({ members: playerMembers, syncEvent });
      setupDesktopWindows();
      const { rerenderWindow } = renderWindow();
      expect(screen.getByTestId("applied-viewport")).toHaveTextContent(
        JSON.stringify({ center: { lat: 33.3, lng: -12.1 }, zoom: 9 }),
      );

      // Same map, now an image: those degrees would be read as pixels.
      setupMocks({
        members: playerMembers,
        syncEvent,
        mapList: [imageMapRow],
      });
      rerenderWindow();

      expect(screen.getByTestId("applied-viewport")).toHaveTextContent("");
    });

    it("keeps a synced view across a re-render that doesn't change the map", () => {
      setupMocks({ members: playerMembers, syncEvent });
      setupDesktopWindows();
      const { rerenderWindow } = renderWindow();

      setupMocks({ members: playerMembers, syncEvent });
      rerenderWindow();

      expect(screen.getByTestId("applied-viewport")).toHaveTextContent(
        JSON.stringify({ center: { lat: 33.3, lng: -12.1 }, zoom: 9 }),
      );
    });

    it("drops a show-me jump once the map's image is removed, but keeps the highlight", async () => {
      setupMocks({ mapList: [imageMapRow] });
      setupDesktopWindows();
      const user = userEvent.setup();
      // A first render to give the window a zoom to centre at.
      const focusRequest = {
        mapId: "map-1",
        kind: "marker" as const,
        featureId: "marker-1",
        position: { lat: 700, lng: 900 },
        requestId: "focus-1",
      };
      const { rerenderWindow } = renderWindow({ focusRequest });
      await user.click(screen.getByRole("button", { name: "Report viewport" }));
      expect(screen.getByTestId("applied-viewport")).toHaveTextContent(
        JSON.stringify({ center: { lat: 700, lng: 900 }, zoom: 7 }),
      );

      setupMocks({ mapList: [defaultMapRow] });
      rerenderWindow();

      // A pixel offset applied as degrees would land in another hemisphere.
      expect(screen.getByTestId("applied-viewport")).toHaveTextContent("");
      expect(screen.getByTestId("focused-feature")).toHaveTextContent(
        "marker-1",
      );
    });
  });

  it("re-reads the map list when a sync names a map it doesn't know yet", () => {
    const { reexecuteMaps } = setupMocks({
      members: playerMembers,
      syncEvent: {
        campaignId: "camp-1",
        mapId: "map-new",
        center: { lat: 1, lng: 2 },
        zoom: 5,
        broadcasterId: "user-1",
      },
    });
    setupDesktopWindows();
    renderWindow();

    expect(reexecuteMaps).toHaveBeenCalledWith({
      requestPolicy: "network-only",
    });
    // Not applied to the map that is showing.
    expect(screen.getByTestId("applied-viewport")).toHaveTextContent("");
  });

  describe("sync and focus together", () => {
    const sync = {
      campaignId: "camp-1",
      mapId: "map-1",
      center: { lat: 33.3, lng: -12.1 },
      zoom: 9,
      broadcasterId: "user-1",
    };

    it("lets a later show-me-on-the-map win over an earlier sync", () => {
      localStorage.setItem(
        "campaignos:mapViewport:camp-1:map-1",
        JSON.stringify({
          center: { lat: 0, lng: 0 },
          zoom: 11,
          space: "tiles",
        }),
      );
      setupMocks({ members: playerMembers, syncEvent: sync });
      setupDesktopWindows();
      renderWindow({
        focusRequest: {
          mapId: "map-1",
          kind: "marker",
          featureId: "mk-1",
          position: { lat: 44.4, lng: -8.8 },
          requestId: "focus-1",
        },
      });

      expect(screen.getByTestId("applied-viewport")).toHaveTextContent(
        JSON.stringify({ center: { lat: 44.4, lng: -8.8 }, zoom: 11 }),
      );
    });

    it("does not carry a sync onto a map the reader switched to", async () => {
      const user = userEvent.setup();
      setupMocks({
        members: playerMembers,
        mapList: [
          defaultMapRow,
          { ...imageMapRow, id: "map-2", name: "Dungeon" },
        ],
        syncEvent: sync,
      });
      setupDesktopWindows();
      renderWindow();

      await user.click(screen.getByRole("button", { name: "Dungeon" }));

      expect(screen.getByTestId("applied-viewport")).not.toHaveTextContent(
        "33.3",
      );
    });
  });

  describe("KAN-227 show-me-on-the-map focus", () => {
    it("centres the viewport on a focus request's position and marks the feature, keeping the client's remembered zoom", () => {
      localStorage.setItem(
        "campaignos:mapViewport:camp-1:map-1",
        JSON.stringify({
          center: { lat: 0, lng: 0 },
          zoom: 11,
          space: "tiles",
        }),
      );
      setupMocks();
      setupDesktopWindows();
      renderWindow({
        focusRequest: {
          mapId: "map-1",
          kind: "marker",
          featureId: "mk-1",
          position: { lat: 44.4, lng: -8.8 },
          requestId: "focus-1",
        },
      });

      expect(screen.getByTestId("applied-viewport")).toHaveTextContent(
        JSON.stringify({ center: { lat: 44.4, lng: -8.8 }, zoom: 11 }),
      );
      expect(screen.getByTestId("focused-feature")).toHaveTextContent(
        JSON.stringify({ kind: "marker", id: "mk-1" }),
      );
    });

    it("switches to the map a focus request targets, even if it isn't the one currently selected", () => {
      setupMocks({
        mapList: [
          defaultMapRow,
          { ...imageMapRow, id: "map-2", name: "Dungeon" },
        ],
      });
      setupDesktopWindows();
      renderWindow({
        focusRequest: {
          mapId: "map-2",
          kind: "territory",
          featureId: "tr-1",
          position: { lat: 1, lng: 2 },
          requestId: "focus-2",
        },
      });

      expect(screen.getByRole("button", { name: "Dungeon" })).toHaveAttribute(
        "aria-pressed",
        "true",
      );
      expect(screen.getByTestId("focused-feature")).toHaveTextContent(
        JSON.stringify({ kind: "territory", id: "tr-1" }),
      );
    });

    it("does not mark a feature or push a focused viewport when no focus request has arrived", () => {
      setupMocks();
      setupDesktopWindows();
      renderWindow();

      expect(screen.getByTestId("focused-feature")).toHaveTextContent("");
      expect(screen.getByTestId("applied-viewport")).toHaveTextContent("");
    });
  });

  describe("round-14 map switching", () => {
    const secondMap = { ...defaultMapRow, id: "map-2", name: "Dungeon" };

    it("does not replay a handled show-me request when the window remounts", async () => {
      setupMocks({ mapList: [defaultMapRow, secondMap] });
      setupDesktopWindows();
      const user = userEvent.setup();
      const harness = renderWithRealFocus();

      harness.focus({
        mapId: "map-2",
        kind: "marker",
        featureId: "mk-9",
        position: { lat: 5, lng: 6 },
      });
      expect(screen.getByRole("button", { name: "Dungeon" })).toHaveAttribute(
        "aria-pressed",
        "true",
      );

      // The reader goes back to their own map, then minimizes and restores.
      await user.click(screen.getByRole("button", { name: "Main Map" }));
      harness.remount();

      expect(screen.getByRole("button", { name: "Main Map" })).toHaveAttribute(
        "aria-pressed",
        "true",
      );
    });

    it("still honours a request made while the window was closed", () => {
      setupMocks({ mapList: [defaultMapRow, secondMap] });
      setupDesktopWindows();
      renderWindow({
        focusRequest: {
          mapId: "map-2",
          kind: "marker",
          featureId: "mk-9",
          position: { lat: 5, lng: 6 },
          requestId: "focus-new",
        },
        handledRequestId: "focus-old",
      });

      expect(screen.getByRole("button", { name: "Dungeon" })).toHaveAttribute(
        "aria-pressed",
        "true",
      );
    });

    it("doesn't lend the previous map's zoom to a show-me jump onto another map", async () => {
      setupMocks({
        mapList: [
          defaultMapRow,
          { ...imageMapRow, id: "map-2", name: "Dungeon" },
        ],
      });
      setupDesktopWindows();
      const user = userEvent.setup();
      const harness = renderWithRealFocus();

      // A camera on the geographic map...
      await user.click(screen.getByRole("button", { name: "Report viewport" }));
      // ...then "show me" a pin on the image map, which this browser has no
      // remembered view of.
      harness.focus({
        mapId: "map-2",
        kind: "marker",
        featureId: "mk-9",
        position: { lat: 5, lng: 6 },
      });

      expect(screen.getByTestId("applied-viewport")).not.toHaveTextContent(
        '"zoom":7',
      );
    });

    it("disarms the draw tool and a reshape when the map changes", async () => {
      setupMocks({ mapList: [defaultMapRow, secondMap] });
      setupDesktopWindows();
      const user = userEvent.setup();
      renderWindow();

      await user.click(screen.getByRole("button", { name: "Edit map" }));
      await user.click(
        screen.getByRole("button", { name: "Reshape Thornwood" }),
      );
      expect(screen.getByTestId("reshape-territory-id")).toHaveTextContent(
        "territory-1",
      );
      await user.click(screen.getByRole("button", { name: "Dungeon" }));
      expect(screen.getByTestId("reshape-territory-id")).toHaveTextContent("");

      await user.click(screen.getByRole("button", { name: "Arm marker mode" }));
      expect(screen.getByTestId("draw-mode")).toHaveTextContent("marker");
      await user.click(screen.getByRole("button", { name: "Main Map" }));
      expect(screen.getByTestId("draw-mode")).toHaveTextContent("none");
    });

    it("drops a reshape whose territory has been deleted", async () => {
      setupMocks();
      setupDesktopWindows();
      const user = userEvent.setup();
      renderWindow();

      await user.click(screen.getByRole("button", { name: "Edit map" }));
      await user.click(
        screen.getByRole("button", { name: "Reshape Thornwood" }),
      );
      // Another writer deletes it; the next read no longer has it.
      setupMocks({ territoryList: [] });
      await user.click(screen.getByRole("button", { name: "Arm marker mode" }));

      expect(screen.getByTestId("reshape-territory-id")).toHaveTextContent("");
    });

    it("draws only the rows that belong to the selected map", () => {
      setupMocks({
        markerList: [
          { ...markers[0], mapId: "map-1" },
          {
            id: "marker-old",
            mapId: "map-0",
            name: "Previous Map Pin",
            lat: 3,
            lng: 4,
            description: null,
          },
        ] as never,
      });
      setupDesktopWindows();
      renderWindow();

      expect(screen.getByText("Old Mill")).toBeInTheDocument();
      expect(screen.queryByText("Previous Map Pin")).not.toBeInTheDocument();
    });
  });

  describe("territories the map can't draw", () => {
    const broken = {
      id: "territory-bad",
      name: "Typo Ward",
      type: "district",
      // One bracket level short — Leaflet throws on this mid-render.
      geometry: JSON.stringify({
        type: "Polygon",
        coordinates: [
          [0, 0],
          [1, 0],
          [1, 1],
          [0, 0],
        ],
      }),
      description: null,
    };

    it("leaves them off the canvas and lists them where a writer can fix them", async () => {
      setupMocks({ territoryList: [...territories, broken] });
      const { openWindow } = setupDesktopWindows();
      const user = userEvent.setup();
      renderWindow();

      expect(
        screen.queryByRole("button", { name: "Territory Typo Ward" }),
      ).not.toBeInTheDocument();
      expect(
        screen.getByRole("button", { name: "Territory Thornwood" }),
      ).toBeInTheDocument();
      expect(screen.getByRole("alert")).toHaveTextContent("Typo Ward");

      await user.click(screen.getByRole("button", { name: "Fix or delete" }));
      expect(openWindow).toHaveBeenCalledWith(
        expect.objectContaining({ title: "Edit: Typo Ward" }),
      );
    });

    it("tells a player without offering an edit", () => {
      setupMocks({ members: playerMembers, territoryList: [broken] });
      setupDesktopWindows();
      renderWindow();

      expect(screen.getByRole("alert")).toHaveTextContent("Typo Ward");
      expect(
        screen.queryByRole("button", { name: "Fix or delete" }),
      ).not.toBeInTheDocument();
    });
  });

  describe("map switcher", () => {
    const secondMap = { ...defaultMapRow, id: "map-2", name: "Dungeon" };

    it("renders a tab per map, defaulting to the first", () => {
      setupMocks({ mapList: [defaultMapRow, secondMap] });
      setupDesktopWindows();
      renderWindow();

      expect(screen.getByRole("button", { name: "Main Map" })).toHaveAttribute(
        "aria-pressed",
        "true",
      );
      expect(screen.getByRole("button", { name: "Dungeon" })).toHaveAttribute(
        "aria-pressed",
        "false",
      );
    });

    it("switches maps and persists the choice for next time this window opens", async () => {
      setupMocks({ mapList: [defaultMapRow, secondMap] });
      setupDesktopWindows();
      const user = userEvent.setup();
      renderWindow();

      await user.click(screen.getByRole("button", { name: "Dungeon" }));

      expect(screen.getByRole("button", { name: "Dungeon" })).toHaveAttribute(
        "aria-pressed",
        "true",
      );
      expect(screen.getByRole("button", { name: "Main Map" })).toHaveAttribute(
        "aria-pressed",
        "false",
      );
      expect(localStorage.getItem("campaignos:selectedMap:camp-1")).toBe(
        "map-2",
      );
    });

    it("shows an empty state with a create-map button for a writer when the campaign has no maps", () => {
      setupMocks({ mapList: [] });
      setupDesktopWindows();
      renderWindow();

      expect(
        screen.getByText("This campaign has no maps yet."),
      ).toBeInTheDocument();
      expect(
        screen.getByRole("button", { name: "Create your first map" }),
      ).toBeInTheDocument();
    });

    it("hides the create-map button in the empty state for a Player", () => {
      setupMocks({ mapList: [], members: playerMembers });
      setupDesktopWindows();
      renderWindow();

      expect(
        screen.queryByRole("button", { name: "Create your first map" }),
      ).not.toBeInTheDocument();
    });

    it("hides the map switcher's New/Manage controls for a Player", () => {
      setupMocks({ members: playerMembers });
      setupDesktopWindows();
      renderWindow();

      expect(
        screen.queryByRole("button", { name: "New Map" }),
      ).not.toBeInTheDocument();
      expect(
        screen.queryByRole("button", { name: "Manage this map" }),
      ).not.toBeInTheDocument();
    });

    it("opens a create-map window from the New Map button", async () => {
      setupMocks();
      const { openWindow } = setupDesktopWindows();
      const user = userEvent.setup();
      renderWindow();

      await user.click(screen.getByRole("button", { name: "New Map" }));

      expect(openWindow).toHaveBeenCalledWith(
        expect.objectContaining({ id: "map-form:new", title: "New Map" }),
      );
    });

    it("opens a manage-map window, seeded with the selected map, from the Manage button", async () => {
      setupMocks();
      const { openWindow } = setupDesktopWindows();
      const user = userEvent.setup();
      renderWindow();

      await user.click(screen.getByRole("button", { name: "Manage this map" }));

      expect(openWindow).toHaveBeenCalledWith(
        expect.objectContaining({
          id: "map-form:map-1",
          title: "Manage: Main Map",
        }),
      );
    });
  });
});

// A pin or territory draws its linked entity's name, colour and link, so an
// entity changing (revealed, hidden, renamed) must re-read the features even
// though no MAP change is sent for it.
describe("MapsWindow live refresh on entity changes", () => {
  it("re-reads the selected map's features after an ENTITY change", async () => {
    const { reexecuteMarkers, reexecuteTerritories } = setupMocks();
    setupDesktopWindows();
    const focus = {
      request: null,
      focus: vi.fn(),
      handledRequestId: null,
      markHandled: vi.fn(),
      sync: null,
      pushSync: vi.fn(),
      handledSyncId: null,
      markSyncHandled: vi.fn(),
    };
    const chromeApi = {
      setLoading: vi.fn(),
      setOnRefresh: vi.fn(),
      setTitleBarAction: vi.fn(),
      setHasUnsavedChanges: vi.fn(),
    };
    const tree = (live: LiveUpdatesValue) => (
      <LiveUpdatesContext.Provider value={live}>
        <MapFocusContext.Provider value={focus}>
          <WindowChromeContext.Provider value={chromeApi}>
            <MemoryRouter>
              <MapsWindow />
            </MemoryRouter>
          </WindowChromeContext.Provider>
        </MapFocusContext.Provider>
      </LiveUpdatesContext.Provider>
    );
    const view = render(tree({ seq: 0, changes: [] }));
    reexecuteMarkers.mockClear();
    reexecuteTerritories.mockClear();

    view.rerender(
      tree({
        seq: 1,
        changes: [
          {
            seq: 1,
            resource: "ENTITY",
            action: "UPDATED",
            id: null,
            actorUserId: "st",
          },
        ],
      }),
    );

    await waitFor(() =>
      expect(reexecuteMarkers).toHaveBeenCalledWith({
        requestPolicy: "network-only",
      }),
    );
    expect(reexecuteTerritories).toHaveBeenCalledWith({
      requestPolicy: "network-only",
    });
  });
});

describe("MapsWindow — a failed read", () => {
  it("reports a map list that failed to load", () => {
    setupMocks();
    failQuery(MapsDocument);
    renderWindow();

    expect(screen.getByText("Couldn't reach the server.")).toBeInTheDocument();
  });

  // Unmounting the canvas would throw away a half-drawn territory.
  it("keeps the canvas when a re-read of its pins fails", () => {
    setupMocks();
    failQuery(MarkersDocument, { markers: [] });
    renderWindow();

    expect(screen.getByTestId("map-canvas")).toBeInTheDocument();
    expect(screen.getByText(/couldn.t refresh the map/i)).toBeInTheDocument();
  });
});
