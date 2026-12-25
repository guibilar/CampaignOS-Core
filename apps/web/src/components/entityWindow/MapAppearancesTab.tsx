import { useCallback } from "react";
import { useQuery } from "urql";
import { MapPin } from "lucide-react";

import { EntityMapAppearancesDocument } from "../../gql/graphql";
import { useAllMaps } from "../../hooks/useAllMaps";
import { useDesktopWindows } from "../../lib/DesktopWindowsContext";
import { useCampaignContext } from "../../lib/CampaignContext";
import { useLiveRefresh } from "../../lib/LiveUpdatesContext";
import {
  isHiddenFromPlayers,
  STORYTELLER_ONLY_LABEL,
} from "../../lib/mapVisibility";
import { useMapFocus } from "../../lib/MapFocusContext";
import { windowQueryGate } from "../WindowQueryGate";
import { StaleNotice } from "../StaleNotice";
import { territoryFocusPoint } from "../mapLabels";
import type { MapPosition } from "../MapCanvas";
import { useReportTabChrome } from "./tabChromeSync";
import type { ReportTabChrome } from "./tabChromeSync";
import type { EntitySummary } from "./types";
import styles from "../EntityWindow.module.css";
import { Badge, EmptyState, Icon, RowButton } from "@campaignos/ui";

// A territory only carries its geometry (see entityMapAppearances.graphql),
// not a ready-made point — this is the same defensive JSON.parse
// MapsWindow's own territory rendering already uses, since geometry is
// stored as a JSON-encoded string rather than a structured field.
function territoryCentroid(geometryJson: string): MapPosition | null {
  try {
    const geometry = JSON.parse(geometryJson) as Record<string, unknown>;
    return territoryFocusPoint(geometry);
  } catch {
    return null;
  }
}

// Where this entity sits on the campaign's maps. Marker.entityId and
// Territory.entityId have existed since KAN-116/121/122, but both map
// queries require a mapId, so the link was only ever readable in the
// direction map -> entity. Entity.markers / Entity.territories (added in the
// map module, alongside noteLinks' Entity.backlinks) answer the other way.
export function MapAppearancesTab({
  campaignId,
  entity,
  onReportChrome,
}: {
  campaignId: string;
  entity: EntitySummary;
  onReportChrome: ReportTabChrome;
}) {
  const [{ data, fetching, error }, reexecute] = useQuery({
    query: EntityMapAppearancesDocument,
    variables: { id: entity.id },
  });
  const [{ data: mapsData }, reexecuteMaps] = useAllMaps({ campaignId });
  const { layout, toggle, bringToFront, restoreWindow } = useDesktopWindows();
  const { focus } = useMapFocus();
  const { isWriter } = useCampaignContext();

  const refetch = useCallback(() => {
    reexecute({ requestPolicy: "network-only" });
    reexecuteMaps({ requestPolicy: "network-only" });
  }, [reexecute, reexecuteMaps]);

  // A pin moved, renamed, hidden or deleted is a MAP change; so is a map
  // being hidden, which removes every appearance on it from a player's list.
  useLiveRefresh(["MAP"], refetch);

  const mapsById = new Map((mapsData?.maps ?? []).map((map) => [map.id, map]));
  const mapNames = new Map(
    [...mapsById].map(([id, map]) => [id, map.name] as const),
  );

  useReportTabChrome(onReportChrome, fetching && !data, refetch);

  function openMapsWindow() {
    const mapsWindow = layout.maps;
    if (!mapsWindow || mapsWindow.hidden) {
      toggle("maps");
    } else if (mapsWindow.minimized) {
      restoreWindow("maps");
    } else {
      bringToFront("maps");
    }
  }

  // KAN-227: raising the window used to be as close as this could get to
  // "show me" — the map canvas had no cross-window API for centring on one
  // pin, so the reader was left with only the map's name in hand. focus()
  // (MapFocusContext) is that channel now; MapsWindow applies it the same
  // way it already applies a Storyteller's forceSyncViewport.
  function showOnMap(appearance: {
    id: string;
    kind: "Marker" | "Territory";
    mapId: string;
    position: MapPosition | null;
  }) {
    // Only a map the viewer's map list contains can be shown. Focusing one it
    // doesn't (hidden since this tab loaded) would have the Maps window
    // select it, find it missing and fall back to the first map — dropping
    // whatever the viewer had open, for nothing.
    if (appearance.position && mapNames.has(appearance.mapId)) {
      focus({
        mapId: appearance.mapId,
        kind: appearance.kind === "Marker" ? "marker" : "territory",
        featureId: appearance.id,
        position: appearance.position,
      });
    }
    openMapsWindow();
  }

  const gate = windowQueryGate({
    fetching: fetching && !data,
    error,
    loaded: Boolean(data),
    noun: "map appearances",
  });
  if (gate) {
    return gate;
  }

  const staleNotice = (
    <StaleNotice error={error} noun="map appearances" onRetry={refetch} />
  );

  const markers = data?.entity?.markers ?? [];
  const territories = data?.entity?.territories ?? [];
  const appearances = [
    ...markers.map((marker) => ({
      id: marker.id,
      kind: "Marker" as const,
      name: marker.name,
      mapId: marker.mapId,
      description: marker.description,
      visibility: marker.visibility,
      position: { lat: marker.lat, lng: marker.lng } as MapPosition | null,
    })),
    ...territories.map((territory) => ({
      id: territory.id,
      kind: "Territory" as const,
      name: territory.name,
      mapId: territory.mapId,
      description: territory.description,
      visibility: territory.visibility,
      position: territoryCentroid(territory.geometry),
    })),
  ];

  if (appearances.length === 0) {
    return (
      <>
        {staleNotice}
        <EmptyState>{entity.name} is not pinned on any map yet.</EmptyState>
      </>
    );
  }

  return (
    <>
      {staleNotice}
      <ul className={styles.appearanceList}>
        {appearances.map((appearance) => (
          <li key={`${appearance.kind}-${appearance.id}`}>
            <RowButton
              data-stacked="true"
              className={styles.appearanceRow}
              onClick={() => showOnMap(appearance)}
            >
              <span className={styles.appearanceName}>
                <Icon icon={MapPin} size={13} aria-hidden="true" />
                {appearance.name}
              </span>
              <span className={styles.appearanceMeta}>
                {appearance.kind} ·{" "}
                {mapNames.get(appearance.mapId) ?? "Unknown map"}
                {isWriter &&
                (isHiddenFromPlayers(appearance.visibility) ||
                  isHiddenFromPlayers(
                    mapsById.get(appearance.mapId)?.visibility,
                  )) ? (
                  <>
                    {" "}
                    <Badge
                      size="sm"
                      variant="warning"
                      title="Players and observers can't see this"
                    >
                      {STORYTELLER_ONLY_LABEL}
                    </Badge>
                  </>
                ) : null}
              </span>
              {appearance.description ? (
                <span className={styles.appearanceDescription}>
                  {appearance.description}
                </span>
              ) : null}
            </RowButton>
          </li>
        ))}
      </ul>
    </>
  );
}
