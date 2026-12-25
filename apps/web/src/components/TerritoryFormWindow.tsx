import type { FormEvent } from "react";
import { useMemo, useState } from "react";
import { useMutation } from "urql";
import {
  Button,
  DestructiveConfirmActions,
  Form,
  FormError,
  FormField,
  Input,
  Textarea,
} from "@campaignos/ui";

import {
  CreateTerritoryDocument,
  DeleteTerritoryDocument,
  UpdateTerritoryDocument,
} from "../gql/graphql";
import type { EntityCategory, MapVisibility } from "../gql/graphql";
import { useAllEntities } from "../hooks/useAllEntities";
import { useAllMaps } from "../hooks/useAllMaps";
import type { AddEditMode } from "../hooks/useAddEditWindow";
import { useLatestError } from "../hooks/useLatestError";
import { formatGraphQLError } from "../lib/graphqlError";
import { changedFields } from "../lib/changedFields";
import {
  useWindowChromeSync,
  useWindowUnsavedChanges,
} from "../lib/WindowChromeContext";
import {
  MAX_MAP_FEATURE_DESCRIPTION_LENGTH,
  MAX_MAP_FEATURE_NAME_LENGTH,
} from "../lib/mapFieldLimits";
import { EntitySelectField } from "./EntitySelectField";
import { MapVisibilityField } from "./MapVisibilityField";
import { useFeatureVisibility } from "../hooks/useFeatureVisibility";
import { ringsIn } from "./mapLabels";
import { territoryShapeProblem } from "@campaignos/domain";
import styles from "./TerritoryFormWindow.module.css";

// A Territory can represent a faction/org's holdings or a plain geographic
// subdivision (KAN-122) — enforced server-side too (TerritoryService).
const LINKABLE_CATEGORIES: EntityCategory[] = ["ORGANIZATION", "LOCATION"];

export interface TerritoryRow {
  id: string;
  entityId?: string | null;
  entity?: {
    id: string;
    name: string;
    type: string;
    category: string;
    description?: string | null;
    image?: string | null;
    color?: string | null;
    visibility: string;
    hiddenFromGraph: boolean;
  } | null;
  name: string;
  type: string;
  geometry: string;
  description?: string | null;
  visibility?: MapVisibility | null;
}

export interface TerritoryFormWindowProps {
  campaignId: string;
  // Only used on create — see MarkerFormWindow's mapId prop for why a
  // territory's map is fixed once drawn.
  mapId: string;
  /** The map's visibility when the form opened; the live value wins once loaded. */
  mapVisibility?: MapVisibility | null;
  mode: AddEditMode<TerritoryRow>;
  onSaved: () => void;
  onClose: () => void;
  // Second entry point (KAN-161/162) into the visual shape editor, alongside
  // the map popup's own "Edit shape" action — for a writer already in this
  // form who wants to reshape without closing and reopening from the map.
  onEditShape?: (item: TerritoryRow) => void;
}

const DEFAULT_GEOMETRY = JSON.stringify(
  {
    type: "Polygon",
    coordinates: [
      [
        [0, 0],
        [1, 0],
        [1, 1],
        [0, 1],
        [0, 0],
      ],
    ],
  },
  null,
  2,
);

// The Add/Edit form content for a single map territory — opened via
// useAddEditWindow, same pattern as SessionFormWindow/EventFormWindow.
// The geometry textarea is normally filled in by drawing the shape on the
// map (KAN-115); it stays editable as the escape hatch for pasting or
// tweaking a ring by hand.
export function TerritoryFormWindow({
  campaignId,
  mapId,
  mapVisibility,
  mode,
  onSaved,
  onClose,
  onEditShape,
}: TerritoryFormWindowProps) {
  const [createState, createTerritory] = useMutation(CreateTerritoryDocument);
  const [updateState, updateTerritory] = useMutation(UpdateTerritoryDocument);
  const [deleteState, deleteTerritory] = useMutation(DeleteTerritoryDocument);
  const [validationError, setValidationError] = useState<string | null>(null);
  const [confirmingDelete, setConfirmingDelete] = useState(false);
  // Any edit since the form opened. The shape editor works on the saved row
  // and closes this form, so leaving for it with unsaved edits would drop
  // them without a word.
  const [dirty, setDirty] = useState(false);
  useWindowUnsavedChanges(dirty);

  // Forms have nothing to "refresh" — only the blocking loading state
  // applies while a save is in flight.
  useWindowChromeSync(
    createState.fetching || updateState.fetching || deleteState.fetching,
  );

  // In create mode these are seed values from whatever opened the form — a
  // polygon drawn on the map supplies the geometry — rather than a saved row,
  // so every field is optional.
  const initialTerritory: Partial<TerritoryRow> | null =
    mode.mode === "edit" ? mode.item : (mode.initial ?? null);

  // The linked entity's visibility seeds a new territory's (a hidden faction's
  // holdings start hidden). EntitySelectField runs this same query, so urql
  // answers it from cache.
  const [selectedEntityId, setSelectedEntityId] = useState(
    initialTerritory?.entityId ?? "",
  );
  const [{ data: entitiesData }] = useAllEntities({
    campaignId,
    pause: !campaignId,
  });
  const selectedEntity =
    entitiesData?.entities.find((entity) => entity.id === selectedEntityId) ??
    null;
  const [visibility, setVisibility] = useFeatureVisibility({
    saved: mode.mode === "edit" ? (mode.item.visibility ?? "PUBLIC") : null,
    linkedEntityVisibility: selectedEntity?.visibility,
    linkChanged:
      mode.mode === "edit" && selectedEntityId !== (mode.item.entityId ?? ""),
  });
  // Read live rather than from the prop alone: the form is built once when it
  // opens, and the map can be hidden or revealed while it is open.
  const [{ data: mapsData }] = useAllMaps({ campaignId });
  const currentMapVisibility =
    mapsData?.maps?.find((map) => map.id === mapId)?.visibility ??
    mapVisibility;

  const [geometryValue, setGeometryValue] = useState(
    initialTerritory?.geometry ?? DEFAULT_GEOMETRY,
  );

  // The visual shape editor only handles a simple single-ring polygon — the
  // same shape the draw tool itself can produce. Anything else (holes,
  // MultiPolygon) keeps using this raw-JSON textarea.
  //
  // Judged on the saved geometry, because that is what the editor is handed:
  // judging the textarea let a hand-edited single ring open the editor on a
  // stored shape it cannot handle.
  const savedGeometry = mode.mode === "edit" ? mode.item.geometry : null;
  const canEditShape = useMemo(() => {
    if (savedGeometry === null) {
      return false;
    }
    try {
      return ringsIn(JSON.parse(savedGeometry)).length === 1;
    } catch {
      return false;
    }
  }, [savedGeometry]);

  function handleEditShape() {
    if (mode.mode !== "edit" || !onEditShape || !canEditShape) {
      return;
    }
    if (dirty) {
      setValidationError("Save your changes before editing the shape.");
      return;
    }
    onEditShape(mode.item);
    onClose();
  }

  async function handleDelete() {
    if (mode.mode !== "edit") {
      return;
    }
    const result = await deleteTerritory({ id: mode.item.id });
    if (result.data?.deleteTerritory) {
      onSaved();
      onClose();
    }
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setValidationError(null);

    const form = event.currentTarget;
    const data = new FormData(form);
    const name = String(data.get("name") ?? "").trim();
    const type = String(data.get("type") ?? "").trim();
    const geometry = String(data.get("geometry") ?? "").trim();
    const description = String(data.get("description") ?? "").trim();
    // The picker's "None" option submits an empty string; the API wants an
    // explicit null to mean unlinked.
    const entityId = String(data.get("entityId") ?? "") || null;

    // `required` alone doesn't stop a whitespace-only value (the browser
    // only checks the raw value is non-empty) — check each trimmed field
    // explicitly and surface it, instead of silently doing nothing.
    if (!name) {
      setValidationError("Name is required.");
      return;
    }

    if (!type) {
      setValidationError("Type is required.");
      return;
    }

    if (!geometry) {
      setValidationError("Geometry is required.");
      return;
    }

    // An untouched shape isn't re-checked (or re-sent): renaming a territory
    // saved before a rule existed must not be blocked by that rule.
    const geometryChanged =
      mode.mode === "create" || geometry !== mode.item.geometry.trim();
    if (geometryChanged) {
      let parsedGeometry: unknown;
      try {
        parsedGeometry = JSON.parse(geometry);
      } catch {
        setValidationError("Geometry must be valid JSON.");
        return;
      }
      // The same rule the server applies, checked here so a typo in the
      // textarea reads as a message on the form rather than a round trip.
      const geometryProblem = territoryShapeProblem(parsedGeometry);
      if (geometryProblem) {
        setValidationError(
          `The map can't draw this shape: ${geometryProblem}.`,
        );
        return;
      }
    }

    if (mode.mode === "create") {
      const result = await createTerritory({
        input: {
          campaignId,
          mapId,
          name,
          type,
          geometry,
          description: description || null,
          entityId,
          visibility,
        },
      });
      if (result.data?.createTerritory) {
        setDirty(false);
        onSaved();
        onClose();
      }
    } else {
      // Only what this user changed: saving "Edit info" after a reshape
      // saved from the popup used to put the old shape back.
      const changed = changedFields(
        {
          name: mode.item.name,
          type: mode.item.type,
          geometry: mode.item.geometry.trim(),
          description: mode.item.description ?? null,
          entityId: mode.item.entityId ?? null,
          visibility: mode.item.visibility ?? "PUBLIC",
        },
        {
          name,
          type,
          geometry,
          description: description || null,
          entityId,
          visibility,
        },
      );
      if (Object.keys(changed).length === 0) {
        setDirty(false);
        onClose();
        return;
      }
      const result = await updateTerritory({
        input: { id: mode.item.id, ...changed },
      });
      if (result.data?.updateTerritory) {
        setDirty(false);
        onSaved();
        onClose();
      }
    }
  }

  const latestError = useLatestError(
    createState.error,
    updateState.error,
    deleteState.error,
  );
  const formError = validationError ?? formatGraphQLError(latestError);

  return (
    <Form onSubmit={handleSubmit} onChange={() => setDirty(true)}>
      <FormError>{formError}</FormError>
      <FormField label="Name" htmlFor="territory-name">
        <Input
          id="territory-name"
          name="name"
          defaultValue={initialTerritory?.name ?? ""}
          maxLength={MAX_MAP_FEATURE_NAME_LENGTH}
          required
        />
      </FormField>
      <FormField label="Type" htmlFor="territory-type">
        <Input
          id="territory-type"
          name="type"
          placeholder="e.g. region, district, territory"
          defaultValue={initialTerritory?.type ?? ""}
          required
        />
      </FormField>
      <EntitySelectField
        campaignId={campaignId}
        id="territory-entity"
        name="entityId"
        defaultValue={initialTerritory?.entityId}
        categories={LINKABLE_CATEGORIES}
        onChange={(entityId) => {
          setSelectedEntityId(entityId);
          // A Combobox pick fires no DOM change event for the Form to see.
          setDirty(true);
        }}
        searchable
      />
      <MapVisibilityField
        id="territory-visibility"
        value={visibility}
        onChange={(value) => {
          setVisibility(value);
          setDirty(true);
        }}
        mapIsHidden={currentMapVisibility === "STORYTELLER"}
      />
      {/* Collapsed by default: the shape is normally drawn on the map, so the
          raw ring is reference material rather than something to fill in. The
          summary doubles as the field label — a FormField label inside would
          duplicate it. */}
      <details className={styles.geometryDetails}>
        <summary>Geometry (GeoJSON)</summary>
        <Textarea
          id="territory-geometry"
          name="geometry"
          aria-label="Geometry (GeoJSON)"
          className={styles.geometry}
          value={geometryValue}
          onChange={(event) => setGeometryValue(event.target.value)}
          rows={8}
          required
        />
      </details>
      <FormField label="Description" htmlFor="territory-description">
        <Textarea
          id="territory-description"
          name="description"
          defaultValue={initialTerritory?.description ?? ""}
          maxLength={MAX_MAP_FEATURE_DESCRIPTION_LENGTH}
          rows={3}
        />
      </FormField>
      {mode.mode === "edit" && onEditShape ? (
        <Button
          type="button"
          variant="secondary"
          disabled={!canEditShape}
          onClick={handleEditShape}
        >
          Edit shape on map
        </Button>
      ) : null}
      <DestructiveConfirmActions
        canDelete={mode.mode === "edit"}
        confirming={confirmingDelete}
        onConfirmingChange={setConfirmingDelete}
        prompt="Delete this territory? This can't be undone."
        deleteLabel="Delete"
        onDelete={handleDelete}
        deleting={deleteState.fetching}
        armDisabled={deleteState.fetching}
        onCancel={onClose}
        saveDisabled={createState.fetching || updateState.fetching}
      />
    </Form>
  );
}
