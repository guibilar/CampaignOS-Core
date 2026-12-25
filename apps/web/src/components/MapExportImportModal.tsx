import { useEffect, useRef, useState } from "react";
import { useMutation } from "urql";
import { Download, Upload } from "lucide-react";
import {
  Button,
  FilePickerButton,
  FormActions,
  FormError,
  Icon,
  Modal,
} from "@campaignos/ui";

import { CreateMarkerDocument, CreateTerritoryDocument } from "../gql/graphql";
import { useAllEntities } from "../hooks/useAllEntities";
import { MAP_LINKABLE_CATEGORIES } from "../lib/entityLabels";
import type { EntityCategory, MapVisibility } from "../gql/graphql";
import type { MarkerRow } from "./MarkerFormWindow";
import type { TerritoryRow } from "./TerritoryFormWindow";
import styles from "./MapExportImportModal.module.css";

const EXPORT_FORMAT = "campaignos.geo-map-export";
const EXPORT_VERSION = 1;

interface ExportedMarker {
  name: string;
  lat: number;
  lng: number;
  description: string | null;
  visibility: MapVisibility;
  entityId: string | null;
}

interface ExportedTerritory {
  name: string;
  type: string;
  geometry: Record<string, unknown>;
  description: string | null;
  visibility: MapVisibility;
  entityId: string | null;
}

export interface MapExportImportModalProps {
  campaignId: string;
  mapId: string;
  campaignName: string;
  // Names the downloaded file, so exports of a campaign's different maps
  // don't all land under one filename.
  mapName?: string;
  markers: MarkerRow[];
  territories: TerritoryRow[];
  onClose: () => void;
  onImported: () => void;
}

interface ImportSummary {
  markers: number;
  territories: number;
  failed: number;
  // Rows the file carried that couldn't be read at all (no name, a missing
  // coordinate, a geometry that isn't a shape) — dropped before anything was
  // sent, so the server never saw them and `failed` doesn't count them.
  skipped: number;
  // Created, but without the entity link the file carried: that entity isn't
  // in this campaign (another campaign's export, or deleted since).
  unlinked: number;
}

// What the server lets each kind link to (MarkerService, TerritoryService).
const MARKER_CATEGORIES: EntityCategory[] = ["LOCATION"];
const TERRITORY_CATEGORIES = MAP_LINKABLE_CATEGORIES;

function slugifyFileName(name: string): string {
  const slug = name
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
  return slug || "map";
}

// `visibility` is an additive field within version 1: a file exported before
// it existed carries none and imports PUBLIC, the visibility every row had
// then. A value this build doesn't recognise imports hidden rather than shown.
function parseVisibility(value: unknown): MapVisibility {
  if (value === undefined || value === null || value === "PUBLIC") {
    return "PUBLIC";
  }
  return "STORYTELLER";
}

// Additive within version 1 like `visibility`: older files carry no link.
function parseEntityId(value: unknown): string | null {
  return typeof value === "string" && value.trim() ? value.trim() : null;
}

// Skips a territory whose geometry isn't valid JSON rather than failing the
// whole export — mirrors MapsWindow's own tolerance for a bad row when
// rendering territories on the canvas.
function parseTerritoryGeometry(
  territory: TerritoryRow,
): Record<string, unknown> | null {
  try {
    return JSON.parse(territory.geometry) as Record<string, unknown>;
  } catch {
    console.error(
      `Territory ${territory.id} has geometry that isn't valid JSON; skipping it in the export.`,
    );
    return null;
  }
}

// A territory's geometry is an object in our own exports, but the GraphQL API
// hands it back as a JSON string — a file assembled from API output carries
// that shape, and dropping every such row silently was the worst outcome.
function readGeometry(value: unknown): Record<string, unknown> | null {
  if (typeof value === "string") {
    try {
      const parsed: unknown = JSON.parse(value);
      return parsed && typeof parsed === "object" && !Array.isArray(parsed)
        ? (parsed as Record<string, unknown>)
        : null;
    } catch {
      return null;
    }
  }
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

// Reads back whatever an export produced. Individual malformed entries are
// dropped rather than rejecting the whole file — a hand-edited or partially
// corrupted file should still import what it can.
function parseImportFile(raw: string): {
  markers: ExportedMarker[];
  territories: ExportedTerritory[];
  skipped: number;
} {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    throw new Error("That file isn't valid JSON.");
  }

  if (!parsed || typeof parsed !== "object") {
    throw new Error("That file doesn't look like a map export.");
  }

  const root = parsed as Record<string, unknown>;
  // A hand-written file may leave these out, so their absence is tolerated;
  // a value that names something else is a different file, and a newer
  // version may mean fields this build would misread.
  if (root.format !== undefined && root.format !== EXPORT_FORMAT) {
    throw new Error("That file isn't a CampaignOS map export.");
  }
  if (root.version !== undefined && root.version !== EXPORT_VERSION) {
    throw new Error(
      typeof root.version === "number" && root.version > EXPORT_VERSION
        ? "That file comes from a newer version of CampaignOS and can't be imported here."
        : "That file's export version isn't one this app can read.",
    );
  }
  let skipped = 0;
  const rawMarkers = Array.isArray(root.markers) ? root.markers : [];
  const rawTerritories = Array.isArray(root.territories)
    ? root.territories
    : [];

  const markers: ExportedMarker[] = [];
  for (const item of rawMarkers) {
    if (!item || typeof item !== "object") {
      skipped += 1;
      continue;
    }
    const candidate = item as Record<string, unknown>;
    const name =
      typeof candidate.name === "string" ? candidate.name.trim() : "";
    // Numbers only, never coerced: Number(null), Number("") and Number(false)
    // are all 0, which planted a row with a missing coordinate at 0,0
    // instead of dropping it like any other bad row.
    const lat = candidate.lat;
    const lng = candidate.lng;
    if (
      !name ||
      typeof lat !== "number" ||
      typeof lng !== "number" ||
      !Number.isFinite(lat) ||
      !Number.isFinite(lng)
    ) {
      skipped += 1;
      continue;
    }
    markers.push({
      name,
      lat,
      lng,
      description:
        typeof candidate.description === "string"
          ? candidate.description
          : null,
      visibility: parseVisibility(candidate.visibility),
      entityId: parseEntityId(candidate.entityId),
    });
  }

  const territories: ExportedTerritory[] = [];
  for (const item of rawTerritories) {
    if (!item || typeof item !== "object") {
      skipped += 1;
      continue;
    }
    const candidate = item as Record<string, unknown>;
    const name =
      typeof candidate.name === "string" ? candidate.name.trim() : "";
    const type =
      typeof candidate.type === "string" ? candidate.type.trim() : "";
    const geometry = readGeometry(candidate.geometry);
    if (!name || !type || !geometry) {
      skipped += 1;
      continue;
    }
    territories.push({
      name,
      type,
      geometry,
      description:
        typeof candidate.description === "string"
          ? candidate.description
          : null,
      visibility: parseVisibility(candidate.visibility),
      entityId: parseEntityId(candidate.entityId),
    });
  }

  if (markers.length === 0 && territories.length === 0) {
    throw new Error(
      "That file doesn't contain any readable markers or territories.",
    );
  }

  return { markers, territories, skipped };
}

// Lets a Storyteller back up or move a campaign's geographic map data — the
// markers and territories plotted on the geographic tile layer — as a JSON
// file (KAN map export/import). Kept out of the main actions bar as a single
// trigger button that opens this modal, rather than adding several controls
// there directly.
export function MapExportImportModal({
  campaignId,
  mapId,
  campaignName,
  mapName,
  markers,
  territories,
  onClose,
  onImported,
}: MapExportImportModalProps) {
  // Closing the modal mid-import (Escape, the backdrop) unmounts it; the
  // replay loop must stop there rather than keep creating rows nobody is
  // watching, and must not set state on an unmounted component.
  const unmountedRef = useRef(false);
  useEffect(() => {
    unmountedRef.current = false;
    return () => {
      unmountedRef.current = true;
    };
  }, []);
  const [, createMarker] = useMutation(CreateMarkerDocument);
  const [, createTerritory] = useMutation(CreateTerritoryDocument);
  const [importing, setImporting] = useState(false);
  const [importError, setImportError] = useState<string | null>(null);
  const [importSummary, setImportSummary] = useState<ImportSummary | null>(
    null,
  );

  // The server refuses a row that links an entity of another campaign, so a
  // link is only sent when it will hold.
  const [
    { data: entitiesData, fetching: entitiesFetching, error: entitiesError },
    reexecuteEntities,
  ] = useAllEntities({ campaignId });

  function linkFor(
    row: { entityId: string | null },
    categories: EntityCategory[],
  ): string | null {
    const linked = entitiesData?.entities.some(
      (entity) =>
        entity.id === row.entityId && categories.includes(entity.category),
    );
    return linked ? row.entityId : null;
  }

  const hasData = markers.length > 0 || territories.length > 0;

  function handleExport() {
    const exportedTerritories: ExportedTerritory[] = [];
    for (const territory of territories) {
      const geometry = parseTerritoryGeometry(territory);
      if (!geometry) {
        continue;
      }
      exportedTerritories.push({
        name: territory.name,
        type: territory.type,
        geometry,
        description: territory.description ?? null,
        visibility: territory.visibility ?? "PUBLIC",
        entityId: territory.entityId ?? null,
      });
    }

    const payload = {
      format: EXPORT_FORMAT,
      version: EXPORT_VERSION,
      exportedAt: new Date().toISOString(),
      campaignName,
      markers: markers.map((marker): ExportedMarker => ({
        name: marker.name,
        lat: marker.lat,
        lng: marker.lng,
        description: marker.description ?? null,
        visibility: marker.visibility ?? "PUBLIC",
        entityId: marker.entityId ?? null,
      })),
      territories: exportedTerritories,
    };

    const blob = new Blob([JSON.stringify(payload, null, 2)], {
      type: "application/json",
    });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = mapName
      ? `${slugifyFileName(campaignName)}-${slugifyFileName(mapName)}.json`
      : `${slugifyFileName(campaignName)}-map.json`;
    document.body.appendChild(link);
    link.click();
    link.remove();
    // Not revoked in the same tick: some browsers start the download
    // asynchronously, and revoking first cancels it.
    setTimeout(() => URL.revokeObjectURL(url), 0);
  }

  async function handleFileSelected(file: File) {
    setImportError(null);
    setImportSummary(null);
    setImporting(true);

    try {
      const text = await file.text();
      const {
        markers: importMarkers,
        territories: importTerritories,
        skipped,
      } = parseImportFile(text);

      let markersCreated = 0;
      let territoriesCreated = 0;
      let failed = 0;
      let unlinked = 0;

      // Sequential, not Promise.all: keeps a huge import from firing
      // hundreds of mutations at once against the API.
      for (const marker of importMarkers) {
        if (unmountedRef.current) {
          return;
        }
        const entityId = linkFor(marker, MARKER_CATEGORIES);
        const result = await createMarker({
          input: {
            campaignId,
            mapId,
            name: marker.name,
            lat: marker.lat,
            lng: marker.lng,
            description: marker.description,
            visibility: marker.visibility,
            entityId,
          },
        });
        if (result.data?.createMarker) {
          markersCreated += 1;
          unlinked += marker.entityId && !entityId ? 1 : 0;
        } else {
          failed += 1;
        }
      }

      for (const territory of importTerritories) {
        if (unmountedRef.current) {
          return;
        }
        const entityId = linkFor(territory, TERRITORY_CATEGORIES);
        const result = await createTerritory({
          input: {
            campaignId,
            mapId,
            name: territory.name,
            type: territory.type,
            geometry: JSON.stringify(territory.geometry),
            description: territory.description,
            visibility: territory.visibility,
            entityId,
          },
        });
        if (result.data?.createTerritory) {
          territoriesCreated += 1;
          unlinked += territory.entityId && !entityId ? 1 : 0;
        } else {
          failed += 1;
        }
      }

      if (unmountedRef.current) {
        return;
      }
      setImportSummary({
        markers: markersCreated,
        territories: territoriesCreated,
        failed,
        skipped,
        unlinked,
      });
      if (markersCreated > 0 || territoriesCreated > 0) {
        onImported();
      }
    } catch (error) {
      if (unmountedRef.current) {
        return;
      }
      setImportError(
        error instanceof Error ? error.message : "Unable to import that file.",
      );
    } finally {
      if (!unmountedRef.current) {
        setImporting(false);
      }
    }
  }

  return (
    <Modal open onClose={onClose}>
      <h2>Export / import map data</h2>
      <p className={styles.description}>
        Save this map&apos;s markers and territories to a JSON file, or add
        markers and territories from a previously exported file. This covers the
        geographic tile layer only — a campaign map with a custom uploaded image
        uses pixel coordinates specific to that image, so it isn&apos;t
        included.
      </p>

      <section className={styles.section}>
        <h3>Export</h3>
        <p className={styles.hint}>
          {markers.length} marker{markers.length === 1 ? "" : "s"},{" "}
          {territories.length} territor
          {territories.length === 1 ? "y" : "ies"}
        </p>
        <Button
          type="button"
          variant="secondary"
          disabled={!hasData}
          onClick={handleExport}
        >
          <Icon icon={Download} size={15} aria-hidden="true" />
          Download as JSON
        </Button>
      </section>

      <section className={styles.section}>
        <h3>Import</h3>
        <p className={styles.hint}>
          Adds markers and territories from a file to this map. Existing items
          aren&apos;t changed or removed. A link to an entity is restored when
          that entity is in this campaign.
        </p>
        {entitiesError && !entitiesData ? (
          <FormError>
            Couldn&apos;t load this campaign&apos;s entities, which an import
            needs to restore entity links.{" "}
            <Button
              type="button"
              variant="text"
              onClick={() =>
                reexecuteEntities({ requestPolicy: "network-only" })
              }
            >
              Try again
            </Button>
          </FormError>
        ) : null}
        {importError ? <FormError>{importError}</FormError> : null}
        {importSummary ? (
          <p className={styles.summary}>
            Imported {importSummary.markers} marker
            {importSummary.markers === 1 ? "" : "s"} and{" "}
            {importSummary.territories} territor
            {importSummary.territories === 1 ? "y" : "ies"}.
            {importSummary.failed > 0
              ? ` ${importSummary.failed} item${
                  importSummary.failed === 1 ? "" : "s"
                } failed to import.`
              : ""}
            {importSummary.skipped > 0
              ? ` ${importSummary.skipped} item${
                  importSummary.skipped === 1 ? "" : "s"
                } in the file couldn't be read and ${
                  importSummary.skipped === 1 ? "was" : "were"
                } skipped.`
              : ""}
            {importSummary.unlinked > 0
              ? ` ${importSummary.unlinked} item${
                  importSummary.unlinked === 1 ? "" : "s"
                } lost ${
                  importSummary.unlinked === 1 ? "its" : "their"
                } entity link, because the linked entity isn't in this campaign.`
              : ""}
          </p>
        ) : null}

        <FilePickerButton
          accept="application/json"
          onFileSelected={handleFileSelected}
          // Every link would count as lost before the entities are read.
          disabled={importing || entitiesFetching || !entitiesData}
        >
          <Icon icon={Upload} size={15} aria-hidden="true" />
          {importing ? "Importing…" : "Choose file to import"}
        </FilePickerButton>
      </section>

      <FormActions>
        <Button
          type="button"
          variant="secondary"
          disabled={importing}
          onClick={onClose}
        >
          Close
        </Button>
      </FormActions>
    </Modal>
  );
}
