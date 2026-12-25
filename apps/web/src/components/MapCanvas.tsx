import {
  createContext,
  memo,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import type { LatLngExpression } from "leaflet";
import L from "leaflet";
import type { GeoJsonObject } from "geojson";
import {
  GeoJSON,
  ImageOverlay,
  MapContainer,
  Marker,
  Polyline,
  Popup,
  TileLayer,
  Tooltip,
  useMap,
  useMapEvents,
} from "react-leaflet";
import { LandPlot, MapPin, Pencil, Tag, Trash2, Waypoints } from "lucide-react";
import { Button, IconButton } from "@campaignos/ui";
import "leaflet/dist/leaflet.css";

import {
  boundsFor,
  imageSize,
  imageZoomRange,
  paddedBoundsFor,
} from "./mapImageGeometry";
import {
  fitTerritoryLabelCached,
  geometryFingerprint,
  ringsIn,
} from "./mapLabels";
import type { RingsBounds, TerritoryLabelFit } from "./mapLabels";
import { useColorScheme } from "../hooks/useColorScheme";
import type { ColorScheme } from "../hooks/useColorScheme";
import { safeHexColor, UNLINKED_COLOR } from "../lib/hexColor";
import {
  STORYTELLER_ONLY_LABEL,
  isHiddenFromPlayers,
} from "../lib/mapVisibility";

import markerIconUrl from "leaflet/dist/images/marker-icon.png";
import markerIcon2xUrl from "leaflet/dist/images/marker-icon-2x.png";
import markerShadowUrl from "leaflet/dist/images/marker-shadow.png";

import styles from "./MapCanvas.module.css";

// Leaflet's default marker icon references image paths relative to the
// package itself (works with a plain <script> tag, not a bundler) — without
// this fix every marker renders as a broken image under Vite.
delete (L.Icon.Default.prototype as unknown as { _getIconUrl?: unknown })
  ._getIconUrl;
L.Icon.Default.mergeOptions({
  iconUrl: markerIconUrl,
  iconRetinaUrl: markerIcon2xUrl,
  shadowUrl: markerShadowUrl,
});

// Placeholder viewport — no campaign has real map data yet, so this just
// needs to be a stable, reasonable default rather than a meaningful location.
const DEFAULT_CENTER: LatLngExpression = [20, 0];
const DEFAULT_ZOOM = 3;

// Mirrors EntitySummary (EntityWindow.tsx) so a popup's entity link can open
// the real entity window without a second fetch — this has to carry the same
// fields EntityWindow needs (image, category, color), or opening an entity
// from the map silently drops them (it used to, for image).
export interface MapLinkedEntity {
  id: string;
  name: string;
  type: string;
  category: string;
  description?: string | null;
  image?: string | null;
  // A user-set override for this entity's marker/territory colour. Falls
  // back to colorForEntityType(type) when unset (see resolveFeatureColor).
  color?: string | null;
  visibility: string;
  hiddenFromGraph: boolean;
}

export interface MapMarkerPoint {
  id: string;
  name: string;
  lat: number;
  lng: number;
  description?: string | null;
  entity?: MapLinkedEntity | null;
  /** STORYTELLER draws the pin as hidden-from-players for the writers who see it. */
  visibility?: string | null;
}

export interface MapTerritoryShape {
  id: string;
  name: string;
  type: string;
  geometry: Record<string, unknown>;
  description?: string | null;
  entity?: MapLinkedEntity | null;
  visibility?: string | null;
}

export interface MapImageOverlay {
  url: string;
  width: number;
  height: number;
}

export interface MapPosition {
  lat: number;
  lng: number;
}

// The live camera of a mounted map: where it's centered and how far zoomed
// in. Symmetric in both directions (KAN-130) — `onViewportChange` reports it
// out (e.g. a Storyteller's map broadcasting what they're currently looking
// at), `viewport` pushes one in (e.g. a player's map snapping to it). Neither
// direction is wired to a subscription/mutation here — that's KAN-129/131,
// built on top of this plumbing.
export interface MapViewport {
  center: MapPosition;
  zoom: number;
}

// Which authoring gesture the map is currently armed for (KAN-113). The mode
// is owned by the caller rather than this component so that placing a marker
// can disarm it as a side effect of opening a form — MapCanvas only reports
// what the user did with it.
export type MapDrawMode = "none" | "marker" | "territory";

export interface MapCanvasProps {
  center?: LatLngExpression;
  zoom?: number;
  // Reports the mounted map's live center/zoom whenever a pan or zoom
  // settles — the outward half of KAN-130's live-view plumbing. `center`/
  // `zoom` above only seed the *initial* view (react-leaflet never re-applies
  // them after mount); this is how a caller finds out where the map has
  // moved to since.
  onViewportChange?: (viewport: MapViewport) => void;
  // Pushes a center/zoom to imperatively apply to the already-mounted map —
  // the inward half of KAN-130's live-view plumbing (e.g. snapping a
  // player's map to a Storyteller's). Applied once per genuinely new value
  // (compared to the last one applied, not every render) via `setView`, so
  // it's a one-shot "jump to this view" rather than a continuous lock: the
  // user's own panning afterward is left alone.
  viewport?: MapViewport | null;
  // Identifies the request behind `viewport`. When set, a new key re-applies
  // even an identical value (the same spot synced twice, after the reader
  // panned away), and an unchanged key never re-applies — a value comparison
  // alone can do neither.
  viewportKey?: string | number;
  // Where to put the camera when the map is first shown, or when
  // `initialViewportKey` changes (a switch to another map, or the map's
  // coordinate space changing) — the remembered view for this map. Applied
  // once per key, never again after a later jump, so dismissing a sync or a
  // "show me" no longer snaps the camera back to a stale remembered spot.
  // Null keeps the map's own default: fitting the image, or the tile map's
  // default centre.
  initialViewport?: MapViewport | null;
  initialViewportKey?: string;
  markers?: MapMarkerPoint[];
  territories?: MapTerritoryShape[];
  imageOverlay?: MapImageOverlay | null;
  // Disables every marker popup's Edit/Delete buttons while a delete is in
  // flight, so a slow response can't be raced by a second click.
  markerActionPending?: boolean;
  // Editing is opt-in (view mode is the default): in view mode clicking a
  // feature explains it, in edit mode clicking it changes it. Keeps reading
  // the map during play free of accidental edits.
  editing?: boolean;
  onEditingChange?: (editing: boolean) => void;
  // Opens the world-data window for a feature's linked entity.
  onOpenEntity?: (entity: MapLinkedEntity) => void;
  drawMode?: MapDrawMode;
  // Presence of this callback is what makes the draw toolbar appear — only
  // campaign writers get one, mirroring how onTerritoryClick already gates
  // territory editing.
  onDrawModeChange?: (mode: MapDrawMode) => void;
  // Each of these lights up its own toolbar toggle. A mode whose handler
  // isn't wired gets no button, so the toolbar never shows a control that
  // does nothing.
  onPlaceMarker?: (position: MapPosition) => void;
  // Receives a closed GeoJSON Polygon once the user finishes drawing.
  onCompleteTerritory?: (geometry: Record<string, unknown>) => void;
  onEditMarker?: (marker: MapMarkerPoint) => void;
  onDeleteMarker?: (marker: MapMarkerPoint) => void;
  // Presence of this callback is what makes a marker's pin draggable while
  // editing — reposition-by-drag rather than reopening its edit form just to
  // nudge a coordinate. Fires once, at drag end, with the pin's final
  // position; persistence lives with the caller (same convention as
  // onCompleteTerritory/onReshapeSave).
  // May resolve false when the move didn't persist: the pin is put back.
  onMoveMarker?: (
    marker: MapMarkerPoint,
    position: MapPosition,
  ) => void | Promise<boolean>;
  onTerritoryClick?: (territory: MapTerritoryShape) => void;
  // The id of the territory currently being reshaped (KAN-161), or null.
  // Mutually exclusive with drawMode !== "none" — owned by the caller, same
  // as drawMode itself.
  reshapeTerritoryId?: string | null;
  // Presence of this callback is what shows the popup's/form's "Edit shape"
  // entry points, mirroring onDrawModeChange's gating of the draw toolbar.
  onReshapeTerritory?: (territory: MapTerritoryShape) => void;
  // Fires once with the finished, closed GeoJSON Polygon when the user saves
  // a reshape — persistence itself lives with the caller (KAN-163).
  onReshapeSave?: (
    territoryId: string,
    geometry: Record<string, unknown>,
  ) => void;
  onReshapeCancel?: () => void;
  // Which marker or territory to visibly indicate right now (KAN-227's
  // "show me on the map"), or null for nothing. Centring the camera on it
  // is the caller's job (via `viewport`) — this only drives the highlight.
  focusedFeature?: { kind: "marker" | "territory"; id: string } | null;
  // Reports whether an authoring gesture holds work that isn't saved yet — a
  // half-drawn ring, or a territory being reshaped — so the caller can guard
  // closing its window on it.
  onAuthoringChange?: (inProgress: boolean) => void;
  // True while a reshape save is in flight: Save is disabled so it can't be
  // sent twice.
  reshapeSaving?: boolean;
}

// A polygon needs three corners; below that the finish gesture is ignored
// rather than emitting a degenerate shape.
const MIN_POLYGON_VERTICES = 3;

// Colour comes from the linked entity's *type*, not the entity itself, so all
// cities share one colour and the map stays readable at a glance — and so it
// lines up with filtering by type later. Hand-picked rather than generated:
// these stay distinguishable from each other and from Leaflet's default blue,
// which is what unlinked features keep (KAN-116).
const ENTITY_TYPE_COLORS = [
  "#c2410c",
  "#15803d",
  "#7e22ce",
  "#b91c1c",
  "#0f766e",
  "#a16207",
  "#be185d",
  "#1d4ed8",
];

// UNLINKED_COLOR and the pinIcon innerHTML colour guard live in ../lib/hexColor
// so this component file exports only components (react-refresh).

// OSM's own tile server has only ever served one, light style — there's no
// url param or style switch that makes it render dark. CARTO's Positron/Dark
// Matter basemaps are built from the same OSM data and need no API key, so
// swapping the tile source itself is what lets the map follow the app's
// theme rather than staying light no matter what.
const TILE_URL: Record<ColorScheme, string> = {
  light: "https://{s}.basemaps.cartocdn.com/light_all/{z}/{x}/{y}{r}.png",
  dark: "https://{s}.basemaps.cartocdn.com/dark_all/{z}/{x}/{y}{r}.png",
};

const TILE_ATTRIBUTION =
  '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors &copy; <a href="https://carto.com/attributions">CARTO</a>';

// Stable across reloads and independent of load order: the same type always
// lands on the same colour, which a running counter or index-into-the-list
// wouldn't guarantee once entities are added or removed.
function colorForEntityType(type: string | null | undefined): string {
  if (!type) {
    return UNLINKED_COLOR;
  }

  let hash = 0;
  for (let index = 0; index < type.length; index += 1) {
    hash = (hash * 31 + type.charCodeAt(index)) | 0;
  }

  return ENTITY_TYPE_COLORS[Math.abs(hash) % ENTITY_TYPE_COLORS.length];
}

// A user-set Entity.color always wins — it's a deliberate choice to make a
// specific location/organization stand out or group visually. The type hash
// is only a fallback for entities nobody has coloured yet.
function resolveFeatureColor(entity: MapLinkedEntity | null | undefined) {
  return entity?.color ?? colorForEntityType(entity?.type);
}

// Leaflet's default marker is a fixed-colour PNG sprite, so tinting it means
// drawing our own. A teardrop path keeps the familiar pin silhouette and
// anchors at the point rather than the centre.
//
// Cached per color rather than built fresh on every call: react-leaflet
// replaces a Marker's DOM node whenever its `icon` prop changes reference,
// so a new L.DivIcon on every render was tearing down and rebuilding every
// marker's element on every MapCanvas re-render — including mid-click,
// which silently swallowed the click and never opened the popup.
// Focused is a separate cache entry (not a class swapped in after the fact)
// for the same reason color is cached per-value below: react-leaflet
// replaces a Marker's DOM node whenever the `icon` object's *reference*
// changes, so mutating a shared cached icon in place would restyle every
// marker of that color, not just the focused one.
const pinIconCache = new Map<string, L.DivIcon>();
function pinIcon(color: string, focused = false, hidden = false): L.DivIcon {
  // Validate before it's interpolated into the innerHTML'd markup below — an
  // unrecognised value is coerced to the safe default rather than written into
  // the DOM as-is. The cache key uses the validated colour so one bad value
  // can't poison the entry a valid one would use.
  const safeColor = safeHexColor(color);
  const cacheKey = `${safeColor}:${focused ? "focused" : ""}:${hidden ? "hidden" : ""}`;
  const cached = pinIconCache.get(cacheKey);
  if (cached) {
    return cached;
  }
  // A Storyteller-only pin (only writers ever receive one) is drawn faded with
  // a dashed outline, so what the table can't see reads as such at a glance.
  const className = [
    focused ? styles.focusedPin : "",
    hidden ? styles.hiddenPin : "",
  ]
    .filter(Boolean)
    .join(" ");
  const outline = hidden
    ? `stroke="#ffffff" stroke-width="1.5" stroke-dasharray="3 2"`
    : `stroke="#ffffff" stroke-width="1.5"`;
  const icon = L.divIcon({
    className,
    html: `<svg width="25" height="41" viewBox="0 0 25 41" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">
      <path d="M12.5 0C5.6 0 0 5.6 0 12.5C0 21.9 12.5 41 12.5 41S25 21.9 25 12.5C25 5.6 19.4 0 12.5 0Z" fill="${safeColor}" ${outline}/>
      <circle cx="12.5" cy="12.5" r="4.5" fill="#ffffff"/>
    </svg>`,
    iconSize: [25, 41],
    iconAnchor: [12, 41],
    popupAnchor: [0, -36],
    // A DivIcon has no tooltip anchor of its own, so without this the name
    // label would sit at the pin's tip instead of above its head.
    tooltipAnchor: [0, -34],
  });
  pinIconCache.set(cacheKey, icon);
  return icon;
}

// Draggable point handles for EditableRing. Leaflet's vector/path layers
// (CircleMarker, Polygon) can't be dragged without a plugin — only L.Marker
// supports `draggable` natively, so vertices render as DivIcon markers rather
// than the SVG circles a plain CircleMarker would give. Cached for the same
// reason as pinIcon: a fresh L.DivIcon on every render tears down and rebuilds
// every vertex's DOM node, which can eat the very click/drag it's mid-gesture
// on.
const vertexIconCache = new Map<"start" | "point", L.DivIcon>();
function vertexIcon(kind: "start" | "point"): L.DivIcon {
  const cached = vertexIconCache.get(kind);
  if (cached) {
    return cached;
  }
  const size = kind === "start" ? 16 : 12;
  const icon = L.divIcon({
    className: kind === "start" ? styles.vertexStart : styles.vertexPoint,
    html: "",
    iconSize: [size, size],
    iconAnchor: [size / 2, size / 2],
  });
  vertexIconCache.set(kind, icon);
  return icon;
}

// Non-draggable — clicking one inserts a vertex there rather than moving
// anything. One shared instance is enough: every midpoint looks the same.
const midpointIcon = L.divIcon({
  className: styles.vertexMidpoint,
  html: "",
  iconSize: [8, 8],
  iconAnchor: [4, 4],
});

// A browser double-click fires click, click, dblclick — so the point the user
// finished on has already been appended twice by the time the ring is built.
// Dropping consecutive duplicates keeps that out of the geometry, and means
// the vertex count that matters is the deduplicated one.
function distinctVertices(vertices: MapPosition[]): MapPosition[] {
  return vertices.filter((vertex, index) => {
    const previous = vertices[index - 1];
    return (
      !previous || previous.lat !== vertex.lat || previous.lng !== vertex.lng
    );
  });
}

// GeoJSON positions are [longitude, latitude] — the reverse of Leaflet's
// LatLng — and a linear ring must repeat its first position as its last.
// Both are silent failures if got wrong: the shape saves fine and then
// renders somewhere unexpected, or not at all.
function polygonFrom(vertices: MapPosition[]): Record<string, unknown> {
  const ring = vertices.map((vertex) => [vertex.lng, vertex.lat]);
  ring.push([vertices[0].lng, vertices[0].lat]);

  return { type: "Polygon", coordinates: [ring] };
}

function isTypingTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) {
    return false;
  }
  return (
    target.isContentEditable ||
    target.tagName === "INPUT" ||
    target.tagName === "TEXTAREA" ||
    target.tagName === "SELECT"
  );
}

// On the tile map a click on a wrapped world copy reports, say, lng 200 —
// stored as-is, the pin would land off the copy everyone else is looking at.
// Image maps (CRS.Simple) are plain pixel space and must not be wrapped.
//
// An image map can be panned half its size past each edge (paddedBoundsFor),
// so a click or a drop can land on the empty margin around the picture. A
// point saved there sits off the map for everyone, and on the next image
// swap it is somewhere nobody can scroll to — so on an image map every
// position is pulled back onto the image ([0..height] x [0..width], the same
// box boundsFor draws it in).
function normalizedPosition(
  map: L.Map,
  latlng: L.LatLng,
  imageExtent: ImageExtent | null,
): MapPosition {
  if (map.options.crs !== L.CRS.Simple) {
    const wrapped = latlng.wrap();
    return { lat: wrapped.lat, lng: wrapped.lng };
  }
  const position = { lat: latlng.lat, lng: latlng.lng };
  return imageExtent ? clampToImage(imageExtent, position) : position;
}

// Where a territory corner is, for a ring still being edited. Unlike a pin it
// is not wrapped: wrapping each corner on its own turned an edge across the
// 180° line (178, 185) into one round the world (178, -175). The finished ring
// is moved back as a whole instead — see ringOnMainWorld.
function cornerPosition(
  map: L.Map,
  latlng: L.LatLng,
  imageExtent: ImageExtent | null,
): MapPosition {
  return map.options.crs === L.CRS.Simple
    ? normalizedPosition(map, latlng, imageExtent)
    : { lat: latlng.lat, lng: latlng.lng };
}

// A ring drawn on a repeated copy of the tile map, shifted by whole worlds so
// that its first corner is on the copy everyone else looks at. Every corner
// moves together, so the shape survives; one that crosses the 180° line keeps
// corners past it, which is how GeoJSON on an unwrapped map expresses it.
function ringOnMainWorld(ring: MapPosition[]): MapPosition[] {
  const shift = L.latLng(ring[0]).wrap().lng - ring[0].lng;
  return shift === 0
    ? ring
    : ring.map(({ lat, lng }) => ({ lat, lng: lng + shift }));
}

type ImageExtent = { width: number; height: number };

// The custom map image's pixel size, or null on the tile map. Context rather
// than a prop threaded through every layer: the draw, reshape and marker
// layers all need it, and they sit at different depths under MapContainer.
const ImageExtentContext = createContext<ImageExtent | null>(null);

function isOnImage(extent: ImageExtent, position: MapPosition): boolean {
  return (
    position.lat >= 0 &&
    position.lat <= extent.height &&
    position.lng >= 0 &&
    position.lng <= extent.width
  );
}

function clampToImage(extent: ImageExtent, position: MapPosition): MapPosition {
  return {
    lat: Math.min(Math.max(position.lat, 0), extent.height),
    lng: Math.min(Math.max(position.lng, 0), extent.width),
  };
}

// Whether a document-level shortcut is meant for this map: focus is on the
// page itself, or somewhere inside the map's own wrapper (its toolbar, or the
// Leaflet container a click on the map focuses). An Escape pressed to close
// some other window must not also throw away a half-drawn territory.
function shortcutTargetsMap(map: L.Map): boolean {
  const active = document.activeElement;
  if (!active || active === document.body) {
    return true;
  }
  const wrap = map.getContainer().parentElement ?? map.getContainer();
  return wrap.contains(active);
}

// Leaflet caches its container's pixel dimensions and only recomputes them on
// a window resize. Desktop windows here are resized by dragging their own
// handle (useDesktopWindowsController), which fires no window event — so
// without this the map keeps rendering at its original size inside a resized
// window: grey gutters when grown, clipped tiles when shrunk.
function MapResizeWatcher() {
  const map = useMap();

  useEffect(() => {
    const container = map.getContainer();
    const observer = new ResizeObserver(() => {
      map.invalidateSize();
    });
    observer.observe(container);
    return () => observer.disconnect();
  }, [map]);

  return null;
}

// Must match `.territoryLabel span` in MapCanvas.module.css — the fit is only
// correct if the string is measured in the font it is drawn in.
const LABEL_FONT = "600 100px system-ui, sans-serif";
// Measuring at 100px and dividing keeps the cache key independent of size:
// text width scales linearly with font size.
const MEASURE_SIZE = 100;

const labelWidthCache = new Map<string, number>();

// Per (territoryId, zoom, geometry) label fit, so re-entering a zoom level
// is served from cache instead of re-run from scratch (KAN-225). Module-level
// like labelWidthCache above: it outlives any one TerritoryLabel instance,
// which is the point — a territory whose component unmounts and remounts
// (e.g. scrolled out of the tree) shouldn't lose what was already computed.
const territoryLabelFitCache = new Map<string, TerritoryLabelFit | null>();

// A content fingerprint for a territory's geometry, memoized by object
// identity rather than recomputed on every fit — JSON.stringify-ing a
// territory's full ring data on every pan (this is read on every
// TerritoryLabel re-render, not just when the geometry actually changes)
// would itself be real work. A fresh geometry object only appears when the
// underlying data actually changes (a reshape save, a refetch), so this only
// pays the stringify cost once per genuine change.
const geometryVersionCache = new WeakMap<object, string>();

function geometryVersion(geometry: Record<string, unknown>): string {
  const cached = geometryVersionCache.get(geometry);
  if (cached !== undefined) {
    return cached;
  }
  const version = geometryFingerprint(JSON.stringify(geometry));
  geometryVersionCache.set(geometry, version);
  return version;
}

// Resolved once, not per measurement: jsdom has no canvas and logs a warning
// for every attempt, and a browser that refused once will refuse again.
let measuringContext: CanvasRenderingContext2D | null | undefined;

function labelMeasuringContext(): CanvasRenderingContext2D | null {
  if (measuringContext === undefined) {
    measuringContext = document.createElement("canvas").getContext("2d");
    if (measuringContext) {
      measuringContext.font = LABEL_FONT;
    }
  }
  return measuringContext;
}

// Width of `text` at font-size 1, from the real font. A per-character estimate
// was close enough to size text but not to *fill* a shape with it: the leftover
// width is spent on letter-spacing, so the estimate's error ends up outside the
// territory rather than absorbed. Cached because this runs for every territory
// on every zoom, and the answer only depends on the string.
function measureLabelWidth(text: string): number {
  const cached = labelWidthCache.get(text);
  if (cached !== undefined) {
    return cached;
  }

  const context = labelMeasuringContext();
  // No canvas (jsdom, or a browser refusing the context): fall back to a
  // per-character estimate for uppercase text in a semibold face. Labels come
  // out slightly mis-sized rather than not at all.
  const width = context
    ? context.measureText(text).width / MEASURE_SIZE
    : text.length * 0.68;

  labelWidthCache.set(text, width);
  return width;
}

// A territory's name written across the shape, sized and rotated to fit it.
// Uses a permanent Tooltip rather than a DivIcon Marker so it can't be clicked
// and never steals the territory's own click.
function TerritoryLabel({
  territory,
  view,
}: {
  territory: MapTerritoryShape;
  // Passed in rather than read here: one subscription for the map beats one
  // per territory, which would fire N re-renders on every zoomend.
  view: MapView;
}) {
  const map = useMap();

  // The entity name when linked, since that's the world-data thing the shape
  // stands for; the territory's own name otherwise, so nothing is anonymous.
  // Uppercased here rather than only in CSS: the fit is measured against the
  // glyphs that will actually be drawn, and capitals are appreciably wider.
  const label = (territory.entity?.name ?? territory.name).toUpperCase();

  // The map's own zoom, not view.zoom: on the first render view still holds
  // its seed value while the projections below already use the live zoom,
  // and a fit cached under the wrong bucket was served at the wrong scale
  // later. Read per render; view changing (zoomend) is what re-renders.
  const zoom = map.getZoom();
  const fit = useMemo(
    () =>
      fitTerritoryLabelCached(
        territoryLabelFitCache,
        {
          territoryId: territory.id,
          zoom,
          geometryVersion: geometryVersion(territory.geometry),
          crs: map.options.crs === L.CRS.Simple ? "simple" : "geo",
        },
        ringsIn(territory.geometry).map((ring) =>
          ring.map((position) =>
            map.latLngToLayerPoint([position.lat, position.lng]),
          ),
        ),
        (point) => {
          const latLng = map.layerPointToLatLng([point.x, point.y]);
          return { lat: latLng.lat, lng: latLng.lng };
        },
        { width: measureLabelWidth(label), length: label.length },
        { width: view.width, height: view.height },
        view.bounds,
      ),
    // view.bounds changes on every pan, so this re-executes then too — but on
    // a cache hit, or an off-screen territory, that's cheap; the
    // 10k+-point-in-polygon-test path only runs for a territory this actually
    // needs a fresh fit for (KAN-225).
    [
      map,
      territory.id,
      territory.geometry,
      label,
      zoom,
      view.width,
      view.height,
      view.bounds,
    ],
  );

  if (!fit) {
    return null;
  }

  // The sizing lives on an inner span, not on the Tooltip itself:
  // react-leaflet binds tooltip options once and never re-applies them, so a
  // label styled through the tooltip would keep its mount-time size forever
  // while the map zoomed. Children are ordinary React content and do
  // re-render. The tooltip box itself is styled transparent, so this is
  // visually equivalent.
  return (
    <Tooltip
      permanent
      direction="center"
      position={[fit.center.lat, fit.center.lng]}
      className={styles.territoryLabel}
      interactive={false}
    >
      <span
        data-testid="territory-label"
        style={{
          fontSize: `${fit.fontSize}px`,
          letterSpacing: `${fit.letterSpacing}px`,
          marginRight: `${-fit.letterSpacing}px`,
          transform: `rotate(${fit.angleDeg}deg)`,
          opacity: fit.opacity,
        }}
      >
        {label}
      </span>
    </Tooltip>
  );
}

// Shared popup body for a marker or territory in view mode. The entity link
// is a button rather than an anchor: it opens a desktop window, not a URL.
function FeatureDetails({
  name,
  subtitle,
  description,
  entity,
  onOpenEntity,
}: {
  name: string;
  subtitle?: string;
  description?: string | null;
  entity?: MapLinkedEntity | null;
  onOpenEntity?: (entity: MapLinkedEntity) => void;
}) {
  return (
    <div className={styles.details}>
      <strong>{name}</strong>
      {subtitle ? <span className={styles.entityTag}>{subtitle}</span> : null}
      {description ? <p>{description}</p> : null}
      {entity ? (
        onOpenEntity ? (
          <button
            type="button"
            className={styles.entityLink}
            onClick={() => onOpenEntity(entity)}
          >
            {entity.name} · {entity.type}
          </button>
        ) : (
          <span className={styles.entityTag}>
            {entity.name} · {entity.type}
          </span>
        )
      ) : null}
    </div>
  );
}

// What a territory label's measurements depend on: the projection scale, and
// how much screen there is to judge the shape against. `bounds` is the
// viewport's current extent in the same layer-pixel space `latLngToLayerPoint`
// works in (KAN-225) — null until the map has measured itself, which means
// "don't cull, nothing's known yet" to whoever reads it.
export interface MapView {
  zoom: number;
  width: number;
  height: number;
  bounds: RingsBounds | null;
}

// One subscription for the whole map, feeding every territory label. Resize
// and zoom decide whether a label still fits or has grown past its own
// territory; a pan (moveend) decides whether the territory is even in view —
// all three matter for `bounds`, so a territory that scrolls into frame
// without any zoom or resize still gets a chance to fit its label rather
// than staying culled until the next one happens.
function MapViewWatcher({ onChange }: { onChange: (view: MapView) => void }) {
  const map = useMap();

  const report = useCallback(() => {
    const size = map.getSize();
    const pixelBounds = map.getPixelBounds();
    // A zero-size container (unmeasured yet — the same case
    // fitTerritoryLabel's own oversize check fails open on) makes
    // getPixelBounds() degenerate to a single point, which would cull every
    // territory rather than none. Treat it the same as "not measured yet".
    const measured = size.x > 0 && size.y > 0;
    onChange({
      zoom: map.getZoom(),
      width: size.x,
      height: size.y,
      bounds:
        measured && pixelBounds.min && pixelBounds.max
          ? {
              minX: pixelBounds.min.x,
              maxX: pixelBounds.max.x,
              minY: pixelBounds.min.y,
              maxY: pixelBounds.max.y,
            }
          : null,
    });
  }, [map, onChange]);

  useEffect(report, [report]);

  useMapEvents({
    zoomend: report,
    resize: report,
    moveend: report,
  });

  return null;
}

// Outward half of KAN-130's live-view plumbing: reports the map's live
// center/zoom to whoever is listening (e.g. a Storyteller broadcasting their
// current view, KAN-129/131). Deliberately separate from MapViewWatcher
// above — that one's `onChange` is wired to MapCanvas's own internal `view`
// state purely for territory-label sizing, and never reaches a caller.
// `moveend` covers every pan/zoom that settles (including a `dragend`'s own
// trailing moveend), so subscribing to `dragend` too doesn't add coverage —
// it's still listed alongside `moveend` because that's the pair the ticket
// asks this to report on, and a second call with identical values is
// harmless.
function MapViewportWatcher({
  onChange,
}: {
  onChange?: (viewport: MapViewport) => void;
}) {
  const map = useMap();

  const report = useCallback(() => {
    if (!onChange) {
      return;
    }
    const center = map.getCenter();
    onChange({
      center: { lat: center.lat, lng: center.lng },
      zoom: map.getZoom(),
    });
  }, [map, onChange]);

  useEffect(report, [report]);

  useMapEvents({
    moveend: report,
    dragend: report,
  });

  return null;
}

// Inward half of KAN-130's live-view plumbing: applies an externally-pushed
// center/zoom to the already-mounted map. `viewport` is compared by value
// against the last one this component itself applied (not against the map's
// current live position) — so a re-render that hands back the same values in
// a freshly-allocated object doesn't reapply, and doesn't stomp on wherever
// the user has since panned to. Only a genuinely new incoming value triggers
// another `setView` — a one-shot "jump to this view", not a continuously
// enforced camera lock.
function MapViewportApplier({
  viewport,
  viewportKey,
}: {
  viewport?: MapViewport | null;
  viewportKey?: string | number;
}) {
  const map = useMap();
  const appliedRef = useRef<MapViewport | undefined>(undefined);
  const appliedKeyRef = useRef<string | number | undefined>(undefined);

  useEffect(() => {
    if (!viewport) {
      return;
    }
    if (viewportKey !== undefined) {
      if (appliedKeyRef.current === viewportKey) {
        return;
      }
      appliedKeyRef.current = viewportKey;
      appliedRef.current = viewport;
      map.setView([viewport.center.lat, viewport.center.lng], viewport.zoom);
      return;
    }
    const applied = appliedRef.current;
    if (
      applied &&
      applied.zoom === viewport.zoom &&
      applied.center.lat === viewport.center.lat &&
      applied.center.lng === viewport.center.lng
    ) {
      return;
    }
    appliedRef.current = viewport;
    map.setView([viewport.center.lat, viewport.center.lng], viewport.zoom);
  }, [map, viewport, viewportKey]);

  return null;
}

// The remembered view, applied once per key — on mount (including the
// remount a coordinate-space change forces) and on a switch to another map.
// Rendered before MapViewportApplier, so when both fire in one commit (a sync
// that also switched maps) the jump lands last and wins.
function MapInitialViewApplier({
  viewport,
  viewportKey,
}: {
  viewport?: MapViewport | null;
  viewportKey?: string;
}) {
  const map = useMap();

  useEffect(() => {
    if (viewport) {
      map.setView([viewport.center.lat, viewport.center.lng], viewport.zoom);
    }
    // Keyed on viewportKey alone: a new remembered value for the same key
    // (recorded as the user pans) must not move the camera again.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [map, viewportKey]);

  return null;
}

// react-leaflet only exposes map-level events to children of MapContainer,
// so the click handling for draw modes has to live in its own component
// rather than in the MapCanvas body.
//
// Coordinates are passed through exactly as Leaflet reports them: geographic
// degrees under the tile layer, but pixel offsets into the image under a
// custom map image (CRS.Simple — see the viewport comment below). Marker
// validation accepts both, so there is nothing to normalize here.
function MapDrawLayer({
  drawMode,
  onDrawModeChange,
  onPlaceMarker,
  onCompleteTerritory,
  onVertexCountChange,
}: {
  drawMode: MapDrawMode;
  onDrawModeChange?: (mode: MapDrawMode) => void;
  onPlaceMarker?: (position: MapPosition) => void;
  onCompleteTerritory?: (geometry: Record<string, unknown>) => void;
  // Reports the in-progress ring's length after every place/undo/remove/
  // clear so the caller can show a live point count without owning the ring
  // itself (see setRing below — this fires for free, no extra state-sync).
  onVertexCountChange?: (count: number) => void;
}) {
  // The ref is the source of truth and the state only drives rendering:
  // Leaflet fires both `click`s of a double-click before `dblclick`, so
  // reading vertices from a render-time closure would miss the last points.
  const verticesRef = useRef<MapPosition[]>([]);
  const [vertices, setVertices] = useState<MapPosition[]>([]);

  const setRing = useCallback(
    (ring: MapPosition[]) => {
      verticesRef.current = ring;
      setVertices(ring);
      onVertexCountChange?.(ring.length);
    },
    [onVertexCountChange],
  );

  function finishTerritory() {
    const ring = distinctVertices(verticesRef.current);
    if (ring.length < MIN_POLYGON_VERTICES) {
      return;
    }
    setRing([]);
    onCompleteTerritory?.(
      polygonFrom(
        map.options.crs === L.CRS.Simple ? ring : ringOnMainWorld(ring),
      ),
    );
  }

  const imageExtent = useContext(ImageExtentContext);
  const map = useMapEvents({
    click(event) {
      if (drawMode === "marker") {
        // A pin is one deliberate point: a click on the margin around an
        // image is a miss, not a request for a pin on the image's edge. (A
        // territory's corners are clamped instead, so its outline can be
        // traced along the edge without hitting it pixel-exactly.)
        if (
          imageExtent &&
          map.options.crs === L.CRS.Simple &&
          !isOnImage(imageExtent, {
            lat: event.latlng.lat,
            lng: event.latlng.lng,
          })
        ) {
          return;
        }
        onPlaceMarker?.(normalizedPosition(map, event.latlng, imageExtent));
        return;
      }

      if (drawMode === "territory") {
        setRing([
          ...verticesRef.current,
          cornerPosition(map, event.latlng, imageExtent),
        ]);
      }
    },
    dblclick() {
      if (drawMode === "territory") {
        // Both clicks of the double-click have already appended their
        // vertices, so the ring is whatever has accumulated.
        finishTerritory();
      }
    },
  });

  // Double-click is the "close the ring" gesture while drawing a territory
  // (KAN-115), so its default zoom behaviour has to be off for as long as any
  // mode is armed. Leaflet handlers are imperative — react-leaflet won't
  // re-apply the MapContainer prop after mount, so toggle it directly.
  useEffect(() => {
    if (drawMode === "none") {
      map.doubleClickZoom.enable();
    } else {
      map.doubleClickZoom.disable();
    }
  }, [drawMode, map]);

  useEffect(() => {
    if (drawMode === "none") {
      return;
    }
    function handleKeyDown(event: KeyboardEvent) {
      if (!shortcutTargetsMap(map)) {
        return;
      }
      if (event.key === "Escape") {
        // Claimed, so the window around the map does not close on it too.
        event.preventDefault();
        setRing([]);
        onDrawModeChange?.("none");
        return;
      }
      // Undo the last vertex. Backspace would otherwise navigate back in
      // some browsers, so this has to claim the event — but only when the
      // user isn't typing: a create form from an earlier placement can still
      // be open and focused while the map stays armed, and eating its
      // Backspace would make that field impossible to edit.
      if (
        event.key === "Backspace" &&
        verticesRef.current.length > 0 &&
        !isTypingTarget(event.target)
      ) {
        event.preventDefault();
        setRing(verticesRef.current.slice(0, -1));
      }
    }
    // Bound to the document rather than the map container so the shortcuts
    // work without the map having focus — the user's attention is on the
    // cursor, and Leaflet's container isn't focusable by default.
    //
    // Capture phase: the enclosing window's focus trap runs from React's root
    // listener, which sits below the document, so a bubble listener here would
    // claim the Escape only after the window had acted on it.
    document.addEventListener("keydown", handleKeyDown, { capture: true });
    return () =>
      document.removeEventListener("keydown", handleKeyDown, { capture: true });
  }, [drawMode, map, onDrawModeChange, setRing]);

  // Leaving territory mode by any other route (toolbar toggle, a mode switch)
  // must not strand a half-drawn ring for the next time it's armed.
  useEffect(() => {
    if (drawMode !== "territory" && verticesRef.current.length > 0) {
      setRing([]);
    }
  }, [drawMode, setRing]);

  if (drawMode !== "territory" || vertices.length === 0) {
    return null;
  }

  return (
    <EditableRing
      ring={vertices}
      onChange={setRing}
      closed={false}
      onVertexZeroClick={finishTerritory}
    />
  );
}

// Shared point-editing mechanics for a ring of positions — drag a vertex to
// move it, click one to remove it (or, for vertex 0 while drawing, to close
// the ring instead), click a midpoint handle to insert a new vertex on that
// edge. Used by both MapDrawLayer (an in-progress ring, closed visually only
// once there are enough points to preview) and MapReshapeLayer (an
// already-closed saved territory).
function EditableRing({
  ring,
  onChange,
  closed,
  onVertexZeroClick,
  minVertices,
}: {
  ring: MapPosition[];
  onChange: (ring: MapPosition[]) => void;
  closed: boolean;
  // Draw mode's "click the first point to finish" gesture. Absent in reshape
  // mode, where vertex 0 is just another point to delete.
  onVertexZeroClick?: () => void;
  // Below this count, clicking a vertex to delete it is a no-op rather than
  // shrinking the ring further — reshape mode must always leave a valid
  // polygon. Draw mode passes nothing, matching its existing unguarded
  // behaviour (an incomplete ring simply can't be finished yet).
  minVertices?: number;
}) {
  const map = useMap();
  const imageExtent = useContext(ImageExtentContext);

  if (ring.length === 0) {
    return null;
  }

  // Mirrors the in-progress preview's own rule: a ring only draws its closing
  // edge once it has enough points to be a real polygon, unless it's already
  // a saved shape (`closed`), which always has one.
  const showClosingEdge = closed || ring.length >= MIN_POLYGON_VERTICES;

  const edges: [number, number][] = [];
  for (let index = 0; index < ring.length - 1; index += 1) {
    edges.push([index, index + 1]);
  }
  if (showClosingEdge && ring.length > 1) {
    edges.push([ring.length - 1, 0]);
  }

  return (
    <>
      {/* Closes the shape visually so the user sees the polygon they'll get,
          without committing the ring until they finish/save. */}
      <Polyline
        positions={showClosingEdge ? [...ring, ring[0]] : ring}
        dashArray="6 6"
      />
      {ring.map((vertex, index) => {
        // Only vertex 0 has a "finish" gesture (draw mode) — visually
        // distinguishing it in reshape mode, where it behaves like any other
        // point, would promise a special behaviour that isn't there.
        const isStart = index === 0 && Boolean(onVertexZeroClick);
        return (
          <Marker
            key={`vertex-${index}`}
            position={vertex}
            draggable
            icon={vertexIcon(isStart ? "start" : "point")}
            // Leaflet makes every marker a focusable role=button; without a
            // title each handle is an unnamed stop in the tab order.
            title={
              isStart
                ? `Point ${index + 1} of ${ring.length} (click to finish)`
                : `Point ${index + 1} of ${ring.length}`
            }
            eventHandlers={{
              // Leaflet's Marker distinguishes a drag gesture from a plain
              // click via its own movement threshold, so both handlers below
              // coexist safely.
              drag: (event) => {
                const next = ring.slice();
                next[index] = cornerPosition(
                  map,
                  (event.target as L.Marker).getLatLng(),
                  imageExtent,
                );
                onChange(next);
              },
              dragend: (event) => {
                const handle = event.target as L.Marker;
                const next = ring.slice();
                next[index] = cornerPosition(
                  map,
                  handle.getLatLng(),
                  imageExtent,
                );
                // Dragged past the image's edge, the handle is still where
                // the cursor let go while the point was clamped — put the
                // handle on the point it now stands for.
                handle.setLatLng(next[index]);
                onChange(next);
              },
              // Clicking vertex 0 closes the ring while drawing; clicking any
              // other vertex removes just that point instead — the fix for a
              // mistake buried mid-sequence, without redrawing everything
              // placed after it. Propagation has to stop either way or the
              // map's own click handler appends a duplicate point underneath.
              click: (event) => {
                L.DomEvent.stopPropagation(event);
                if (index === 0 && onVertexZeroClick) {
                  onVertexZeroClick();
                  return;
                }
                // While drawing, the first click of a double-click places a
                // point whose handle then sits right under the cursor, so the
                // second click lands here rather than on the map — and the
                // handle swallows the dblclick too. That second click is the
                // finish gesture, not a request to delete the point just
                // placed: treat it as finishing the ring.
                const clickCount =
                  (event.originalEvent as MouseEvent | undefined)?.detail ?? 1;
                if (
                  onVertexZeroClick &&
                  index === ring.length - 1 &&
                  clickCount >= 2
                ) {
                  onVertexZeroClick();
                  return;
                }
                if (minVertices && ring.length <= minVertices) {
                  return;
                }
                onChange(ring.filter((_, i) => i !== index));
              },
            }}
          />
        );
      })}
      {edges.map(([from, to]) => {
        const midpoint = {
          lat: (ring[from].lat + ring[to].lat) / 2,
          lng: (ring[from].lng + ring[to].lng) / 2,
        };
        return (
          <Marker
            key={`midpoint-${from}-${to}`}
            position={midpoint}
            draggable={false}
            icon={midpointIcon}
            title={`Add a point between ${from + 1} and ${to + 1}`}
            eventHandlers={{
              // Inserting after `from` is correct for the wraparound closing
              // edge too: `from` is ring.length - 1 there, so the new point
              // lands at the end, right before the ring closes back to 0.
              click: (event) => {
                L.DomEvent.stopPropagation(event);
                const next = ring.slice();
                next.splice(from + 1, 0, midpoint);
                onChange(next);
              },
            }}
          />
        );
      })}
    </>
  );
}

// Point-editing layer for an already-saved territory (KAN-161) — a thin
// EditableRing wrapper with reshape mode's own rules: always closed, a floor
// on how far it can shrink, and no special gesture on vertex 0 (there's
// nothing left to "finish"). Ring state itself is owned by MapCanvasImpl,
// which seeds it from the target territory's geometry and is what Save/
// Cancel act on — this stays a thin presentational layer, same convention
// MapDrawLayer follows for onCompleteTerritory.
function MapReshapeLayer({
  ring,
  onChange,
}: {
  ring: MapPosition[];
  onChange: (ring: MapPosition[]) => void;
}) {
  if (ring.length === 0) {
    return null;
  }

  return (
    <EditableRing
      ring={ring}
      onChange={onChange}
      closed
      minVertices={MIN_POLYGON_VERTICES}
    />
  );
}

// Base Leaflet canvas: pan/zoom + tile layer, plus markers/territories
// rendered as Leaflet layers on top (KAN-51). Domain/GraphQL fetching and
// mutation wiring live in MapsWindow, not here — this stays a presentational
// primitive other surfaces (e.g. an entity's "show on map" link) can reuse.
function MapCanvasImpl({
  center = DEFAULT_CENTER,
  zoom = DEFAULT_ZOOM,
  onViewportChange,
  viewport,
  viewportKey,
  initialViewport = null,
  initialViewportKey,
  markers = [],
  territories = [],
  imageOverlay = null,
  markerActionPending = false,
  editing = false,
  onEditingChange,
  onOpenEntity,
  drawMode = "none",
  onDrawModeChange,
  onPlaceMarker,
  onCompleteTerritory,
  onEditMarker,
  onDeleteMarker,
  onMoveMarker,
  onTerritoryClick,
  reshapeTerritoryId = null,
  onReshapeTerritory,
  onReshapeSave,
  onReshapeCancel,
  focusedFeature = null,
  onAuthoringChange,
  reshapeSaving = false,
}: MapCanvasProps) {
  // A custom map image (KAN-52) replaces the geographic tile layer: it
  // switches to Leaflet's CRS.Simple (plain x/y pixel space, no geographic
  // projection) and initializes the viewport from the image's own bounds
  // instead of a center/zoom pair, so it's fully visible on first render
  // rather than requiring the caller to guess a zoom level.
  const viewportProps = imageOverlay
    ? {
        crs: L.CRS.Simple,
        bounds: boundsFor(imageOverlay),
        maxBounds: paddedBoundsFor(imageOverlay),
        ...imageZoomRange(imageOverlay),
      }
    : { center, zoom };

  const colorScheme = useColorScheme();
  const [view, setView] = useState<MapView>({
    zoom,
    width: 0,
    height: 0,
    bounds: null,
  });
  // Both on by default — a map you can't read the names on is the worse
  // starting point. The toggles are for when the labels get in the way of the
  // shapes themselves.
  const [showTerritoryNames, setShowTerritoryNames] = useState(true);
  const [showMarkers, setShowMarkers] = useState(true);
  const [showMarkerNames, setShowMarkerNames] = useState(true);
  // Live count of the in-progress territory ring, for the drawing hint below
  // — owned here rather than by MapDrawLayer's caller so it resets for free
  // whenever drawMode leaves "territory" (MapDrawLayer's own strand-clear
  // effect already routes through setRing, which reports 0).
  const [territoryVertexCount, setTerritoryVertexCount] = useState(0);

  const reshapeTerritory =
    territories.find((t) => t.id === reshapeTerritoryId) ?? null;
  // The ring being reshaped — owned here (not inside MapReshapeLayer) so this
  // component can also show its live point count and drive Save/Cancel from
  // outside the map, the same split MapDrawLayer/territoryVertexCount uses.
  const [reshapeRing, setReshapeRing] = useState<MapPosition[]>([]);
  // Which territory id the ring above was last seeded from — compared during
  // render (React's own "reset state when a prop changes" pattern) rather
  // than in an effect, so entering reshape mode seeds the ring in the same
  // render it becomes visible, and doesn't re-seed on every unrelated
  // re-render while the user's own drags are the source of truth.
  const [seededReshapeId, setSeededReshapeId] = useState<string | null>(null);
  if (reshapeTerritory && reshapeTerritory.id !== seededReshapeId) {
    const [outer] = ringsIn(reshapeTerritory.geometry);
    // EditableRing's ring is open (no duplicate closing point) — the last
    // position of a saved ring repeats the first, so it's dropped here and
    // restored by polygonFrom on save.
    setReshapeRing(outer ? outer.slice(0, -1) : []);
    setSeededReshapeId(reshapeTerritory.id);
  } else if (!reshapeTerritory && seededReshapeId !== null) {
    setSeededReshapeId(null);
  }

  // "Armed" covers both authoring gestures — drawing a new feature or
  // reshaping an existing one — so a click meant for either doesn't leak
  // through to whatever a plain view-mode click would do (e.g. opening a
  // territory's popup).
  //
  // Keyed on the territory actually being on this canvas, not on the id: an
  // id whose territory isn't here (another map, or deleted) has no
  // Save/Cancel bar to leave by, and used to lock popups and both draw
  // buttons with no way out.
  const drawing = drawMode !== "none" || Boolean(reshapeTerritory);

  const authoringInProgress =
    (drawMode === "territory" && territoryVertexCount > 0) ||
    Boolean(reshapeTerritory);
  useEffect(() => {
    onAuthoringChange?.(authoringInProgress);
  }, [authoringInProgress, onAuthoringChange]);
  useEffect(() => () => onAuthoringChange?.(false), [onAuthoringChange]);
  // Draw tools exist only while editing — the toggle is what reveals them.
  const canDrawMarker = editing && Boolean(onDrawModeChange && onPlaceMarker);
  const canDrawTerritory =
    editing && Boolean(onDrawModeChange && onCompleteTerritory);
  const canEdit = Boolean(onEditingChange);

  const imageWidth = imageOverlay?.width;
  const imageHeight = imageOverlay?.height;
  const hasImage = Boolean(imageOverlay);
  const imageExtent = useMemo(
    () =>
      hasImage
        ? imageSize({
            url: "",
            width: imageWidth ?? 0,
            height: imageHeight ?? 0,
          })
        : null,
    [hasImage, imageWidth, imageHeight],
  );

  function toggleDrawMode(mode: MapDrawMode) {
    onDrawModeChange?.(drawMode === mode ? "none" : mode);
  }

  return (
    <div className={styles.wrap}>
      {/* The label toggles are always available — reading the map is not a
          permission — so the toolbar always renders. The edit toggle and the
          draw tools are independently wired on top of it. */}
      <div className={styles.toolbar}>
        <div className={styles.labelToggles}>
          {/* Icon-sized rather than full buttons: these are view preferences
              sitting next to actions, and shouldn't compete with them. */}
          <IconButton
            icon={LandPlot}
            label="Toggle territory names"
            variant="accent"
            aria-pressed={showTerritoryNames}
            onClick={() => setShowTerritoryNames((shown) => !shown)}
          />
          <IconButton
            icon={MapPin}
            label="Toggle markers"
            variant="accent"
            aria-pressed={showMarkers}
            onClick={() => setShowMarkers((shown) => !shown)}
          />
          <IconButton
            icon={Tag}
            label="Toggle marker names"
            variant="accent"
            aria-pressed={showMarkerNames}
            // Names of hidden markers are not a thing to toggle — leaving it
            // live would let the user flip a control with no visible effect.
            disabled={!showMarkers}
            onClick={() => setShowMarkerNames((shown) => !shown)}
          />
        </div>
        {canEdit ? (
          <Button
            type="button"
            variant={editing ? "primary" : "secondary"}
            aria-pressed={editing}
            onClick={() => onEditingChange?.(!editing)}
          >
            {editing ? "Done editing" : "Edit map"}
          </Button>
        ) : null}
        {canDrawMarker ? (
          <Button
            type="button"
            variant={drawMode === "marker" ? "primary" : "secondary"}
            aria-pressed={drawMode === "marker"}
            // Reshaping and drawing can't be active at once — arming one
            // while the other is live would leave two conflicting editors
            // pointed at the same map.
            disabled={Boolean(reshapeTerritory)}
            onClick={() => toggleDrawMode("marker")}
          >
            {drawMode === "marker" ? "Cancel" : "Add marker"}
          </Button>
        ) : null}
        {canDrawTerritory ? (
          <Button
            type="button"
            variant={drawMode === "territory" ? "primary" : "secondary"}
            aria-pressed={drawMode === "territory"}
            disabled={Boolean(reshapeTerritory)}
            onClick={() => toggleDrawMode("territory")}
          >
            {drawMode === "territory" ? "Cancel" : "Draw territory"}
          </Button>
        ) : null}
      </div>
      {drawMode === "territory" ? (
        <p className={styles.drawHint} role="status">
          Click to add a point &middot; click a point to remove it &middot;
          click the first (larger) point or double-click to finish &middot;
          Backspace undoes the last point &middot; Esc cancels
          {territoryVertexCount > 0
            ? ` — ${territoryVertexCount} point${territoryVertexCount === 1 ? "" : "s"} placed`
            : null}
        </p>
      ) : null}
      {reshapeTerritory ? (
        <div className={styles.reshapeBar} role="status">
          <span>
            {reshapeRing.length} point{reshapeRing.length === 1 ? "" : "s"}
          </span>
          <Button
            type="button"
            disabled={
              reshapeSaving || reshapeRing.length < MIN_POLYGON_VERTICES
            }
            onClick={() =>
              onReshapeSave?.(reshapeTerritory.id, polygonFrom(reshapeRing))
            }
          >
            {reshapeSaving ? "Saving…" : "Save shape"}
          </Button>
          <Button type="button" variant="secondary" onClick={onReshapeCancel}>
            Cancel
          </Button>
        </div>
      ) : null}
      <ImageExtentContext.Provider value={imageExtent}>
        <MapContainer
          // Leaflet's `crs` is fixed at map creation and can't be swapped on a
          // live instance — keying on the image overlay's presence/identity
          // forces a full remount whenever a custom map image is added,
          // replaced, or removed, instead of silently keeping the wrong CRS.
          key={imageOverlay ? `image:${imageOverlay.url}` : "tiles"}
          {...viewportProps}
          scrollWheelZoom
          className={drawing ? `${styles.map} ${styles.drawing}` : styles.map}
        >
          <MapResizeWatcher />
          <MapViewWatcher onChange={setView} />
          <MapViewportWatcher onChange={onViewportChange} />
          <MapInitialViewApplier
            viewport={initialViewport}
            viewportKey={initialViewportKey}
          />
          <MapViewportApplier viewport={viewport} viewportKey={viewportKey} />
          <MapDrawLayer
            drawMode={drawMode}
            onDrawModeChange={onDrawModeChange}
            onPlaceMarker={onPlaceMarker}
            onCompleteTerritory={onCompleteTerritory}
            onVertexCountChange={setTerritoryVertexCount}
          />
          {reshapeTerritory ? (
            <MapReshapeLayer ring={reshapeRing} onChange={setReshapeRing} />
          ) : null}
          {imageOverlay ? (
            <ImageOverlay
              url={imageOverlay.url}
              bounds={boundsFor(imageOverlay)}
            />
          ) : (
            <TileLayer
              // Keyed on the scheme rather than relying on react-leaflet to
              // diff-update both `url` and `attribution` in place: a remount
              // on theme change is cheap and guarantees neither prop is left
              // stale.
              key={colorScheme}
              attribution={TILE_ATTRIBUTION}
              url={TILE_URL[colorScheme]}
            />
          )}
          {territories
            // The territory being reshaped is drawn by MapReshapeLayer instead
            // — rendering both here would double up its outline.
            .filter((territory) => territory.id !== reshapeTerritoryId)
            .map((territory) => (
              // react-leaflet's GeoJSON only reacts to a `style` prop change
              // (see its updateGeoJSON) — a changed `data` is otherwise
              // silently ignored on the existing Leaflet layer, so the
              // geometry itself has to be part of the key, or a saved reshape
              // (or a raw GeoJSON textarea edit) wouldn't appear on the map
              // until something else forced this element to remount, like
              // toggling `editing`. focusedFeature deliberately isn't part of
              // the key — it only needs the (already-reactive) style update
              // below, not a remount.
              <GeoJSON
                key={`${territory.id}:${editing}:${JSON.stringify(territory.geometry)}`}
                data={territory.geometry as unknown as GeoJsonObject}
                style={{
                  color: resolveFeatureColor(territory.entity),
                  // Storyteller only: dashed and fainter, the pin's treatment.
                  ...(isHiddenFromPlayers(territory.visibility)
                    ? { dashArray: "6 4", fillOpacity: 0.08 }
                    : {}),
                  className:
                    focusedFeature?.kind === "territory" &&
                    focusedFeature.id === territory.id
                      ? styles.focusedTerritory
                      : undefined,
                }}
              >
                {/* Popup renders in both view and edit mode now (mirroring how
                  markers already work) — suppressed only while a mode is
                  armed, so a click meant to place/edit a point elsewhere
                  isn't swallowed by a popup instead. */}
                {!drawing ? (
                  <Popup>
                    <div className={styles.popup}>
                      <FeatureDetails
                        name={territory.name}
                        subtitle={
                          isHiddenFromPlayers(territory.visibility)
                            ? `${territory.type} · ${STORYTELLER_ONLY_LABEL}`
                            : territory.type
                        }
                        description={territory.description}
                        entity={territory.entity}
                        onOpenEntity={onOpenEntity}
                      />
                      {editing ? (
                        <div className={styles.popupActions}>
                          <IconButton
                            icon={Pencil}
                            label="Edit info"
                            variant="accent"
                            onClick={() => onTerritoryClick?.(territory)}
                          />
                          {onReshapeTerritory &&
                          ringsIn(territory.geometry).length === 1 ? (
                            <IconButton
                              icon={Waypoints}
                              label="Edit shape"
                              variant="accent"
                              onClick={() => onReshapeTerritory(territory)}
                            />
                          ) : null}
                        </div>
                      ) : null}
                    </div>
                  </Popup>
                ) : null}
                {showTerritoryNames ? (
                  <TerritoryLabel territory={territory} view={view} />
                ) : null}
              </GeoJSON>
            ))}
          {(showMarkers ? markers : []).map((marker) => (
            <Marker
              key={marker.id}
              position={[marker.lat, marker.lng]}
              icon={pinIcon(
                resolveFeatureColor(marker.entity),
                focusedFeature?.kind === "marker" &&
                  focusedFeature.id === marker.id,
                isHiddenFromPlayers(marker.visibility),
              )}
              // Only draggable while editing, and only when the caller can
              // actually persist the result — dragging a pin in view mode, or
              // with nowhere for the new position to go, would be a gesture
              // that silently does nothing.
              draggable={editing && Boolean(onMoveMarker)}
              // The pin's accessible name: Leaflet renders every marker as a
              // focusable role=button, and the svg inside is aria-hidden.
              title={
                isHiddenFromPlayers(marker.visibility)
                  ? `${marker.name} (${STORYTELLER_ONLY_LABEL})`
                  : marker.name
              }
              alt={marker.name}
              eventHandlers={{
                dragend: (event) => {
                  const pin = event.target as L.Marker;
                  // Same rule as normalizedPosition: wrapped on the tile map,
                  // pulled back onto the picture on an image map.
                  const latlng = pin.getLatLng();
                  const position = imageExtent
                    ? clampToImage(imageExtent, {
                        lat: latlng.lat,
                        lng: latlng.lng,
                      })
                    : latlng.wrap();
                  if (imageExtent) {
                    pin.setLatLng(position);
                  }
                  const saved = onMoveMarker?.(marker, {
                    lat: position.lat,
                    lng: position.lng,
                  });
                  // A failed save leaves the server where it was, and nothing
                  // re-renders this pin (its position prop never changed) — so
                  // without this it stayed at the drop point, out of step with
                  // what everyone else sees.
                  void Promise.resolve(saved).then((ok) => {
                    if (ok === false) {
                      pin.setLatLng([marker.lat, marker.lng]);
                    }
                  });
                },
              }}
            >
              {/* Fixed-size, unlike territory labels: a marker is a point, so
                there is no shape to scale its name against. */}
              {showMarkerNames ? (
                <Tooltip
                  permanent
                  direction="top"
                  className={styles.markerLabel}
                  interactive={false}
                >
                  <span data-testid="marker-label">{marker.name}</span>
                </Tooltip>
              ) : null}
              <Popup>
                <div className={styles.popup}>
                  <FeatureDetails
                    name={marker.name}
                    description={marker.description}
                    entity={marker.entity}
                    onOpenEntity={onOpenEntity}
                  />
                  {/* Destructive and mutating actions exist only while
                    editing; reading the map never offers them. */}
                  {editing ? (
                    <div className={styles.popupActions}>
                      <IconButton
                        icon={Pencil}
                        label="Edit"
                        variant="accent"
                        disabled={markerActionPending}
                        onClick={() => onEditMarker?.(marker)}
                      />
                      <IconButton
                        icon={Trash2}
                        label="Delete"
                        variant="accent"
                        disabled={markerActionPending}
                        onClick={() => onDeleteMarker?.(marker)}
                      />
                    </div>
                  ) : null}
                </div>
              </Popup>
            </Marker>
          ))}
        </MapContainer>
      </ImageExtentContext.Provider>
    </div>
  );
}

// Memoized so MapsWindow re-rendering for unrelated reasons (settled
// pan/zoom, local UI state, live queries) doesn't cascade into rebuilding
// this whole map — see the pinIconCache comment above for why an
// unnecessary re-render here was breaking marker clicks outright.
export const MapCanvas = memo(MapCanvasImpl);
