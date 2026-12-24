import type { FormEvent } from "react";
import { useState } from "react";
import { useMutation } from "urql";
import {
  CancelSaveActions,
  Form,
  FormError,
  FormField,
  Input,
  Textarea,
} from "@campaignos/ui";

import { CreateMarkerDocument, UpdateMarkerDocument } from "../gql/graphql";
import { useAllEntities } from "../hooks/useAllEntities";
import { useAllMaps } from "../hooks/useAllMaps";
import type { EntityCategory, MapVisibility } from "../gql/graphql";
import type { AddEditMode } from "../hooks/useAddEditWindow";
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
import styles from "./MarkerFormWindow.module.css";

// A Marker represents a place on the map (KAN-121) — only LOCATION-category
// entities are valid links, enforced server-side too (MarkerService).
const LINKABLE_CATEGORIES: EntityCategory[] = ["LOCATION"];

export interface MarkerRow {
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
  lat: number;
  lng: number;
  description?: string | null;
  visibility?: MapVisibility | null;
}

export interface MarkerFormWindowProps {
  campaignId: string;
  // Only used on create — a marker's map is fixed once placed (KAN-41's
  // "repoint by delete + recreate" precedent, since a pixel-space position
  // on one map means nothing on another).
  mapId: string;
  /** The map's visibility when the form opened; the live value wins once loaded. */
  mapVisibility?: MapVisibility | null;
  mode: AddEditMode<MarkerRow>;
  onSaved: () => void;
  onClose: () => void;
}

// The Add/Edit form content for a single map marker — opened via
// useAddEditWindow, same pattern as SessionFormWindow/EventFormWindow.
export function MarkerFormWindow({
  campaignId,
  mapId,
  mapVisibility,
  mode,
  onSaved,
  onClose,
}: MarkerFormWindowProps) {
  const [createState, createMarker] = useMutation(CreateMarkerDocument);
  const [updateState, updateMarker] = useMutation(UpdateMarkerDocument);
  const [validationError, setValidationError] = useState<string | null>(null);
  // Any edit in the form counts — closing the window then asks first.
  const [dirty, setDirty] = useState(false);
  useWindowUnsavedChanges(dirty);

  // Forms have nothing to "refresh" — only the blocking loading state
  // applies while a save is in flight.
  useWindowChromeSync(createState.fetching || updateState.fetching);

  // In create mode these are the seed values from whatever opened the form
  // (map click coordinates, KAN-114) rather than a saved row, so every field
  // is optional and the plain "+ Add Marker" button still gets the defaults.
  const initialMarker: Partial<MarkerRow> | null =
    mode.mode === "edit" ? mode.item : (mode.initial ?? null);

  // A marker with a location linked can go unnamed and borrow that location's
  // name, so the form needs the selected entity's name and not just its id.
  // EntitySelectField below already runs this exact query, so urql serves this
  // from its document cache rather than making a second request.
  const [selectedEntityId, setSelectedEntityId] = useState(
    initialMarker?.entityId ?? "",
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
  // A public marker's name is readable by every member, while the link itself
  // is redacted from viewers who can't see the location. Copying a hidden
  // location's name into a public marker would publish exactly what the
  // redaction withholds, so a hidden location lends its name only to a
  // Storyteller-only marker.
  const selectedEntityName =
    selectedEntity &&
    (selectedEntity.visibility === "PUBLIC" || visibility === "STORYTELLER")
      ? selectedEntity.name
      : null;
  const linkedEntityIsHidden =
    selectedEntity !== null && selectedEntity.visibility !== "PUBLIC";

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setValidationError(null);

    const form = event.currentTarget;
    const data = new FormData(form);
    const typedName = String(data.get("name") ?? "").trim();
    const lat = Number(data.get("lat"));
    const lng = Number(data.get("lng"));
    const description = String(data.get("description") ?? "").trim();
    // The picker's "None" option submits an empty string; the API wants an
    // explicit null to mean unlinked.
    const entityId = String(data.get("entityId") ?? "") || null;

    // Leaving the name blank on a marker that points at a location means
    // "call it whatever the location is called". Resolved here, at create
    // time, so what gets stored is a real name — the server still requires
    // one, and Marker.name stays NOT NULL. It's a snapshot: renaming the
    // location later does not rename markers already placed for it.
    const linkedName = entityId ? selectedEntityName : null;
    const name = typedName || (linkedName ?? "");

    // The browser's own `required` check only sees the raw value, so it would
    // pass a whitespace-only name — and it can't know about the fallback
    // above either. Both reasons the check lives here instead.
    if (!name) {
      setValidationError(
        entityId && linkedEntityIsHidden
          ? "Name the marker yourself, or make it Storyteller only: the linked location isn't public, and every member can read a public marker's name."
          : "Name is required unless a location is linked.",
      );
      return;
    }

    if (!Number.isFinite(lat) || !Number.isFinite(lng)) {
      setValidationError("Latitude and longitude must be valid numbers.");
      return;
    }

    if (mode.mode === "create") {
      const result = await createMarker({
        input: {
          campaignId,
          mapId,
          name,
          lat,
          lng,
          description: description || null,
          entityId,
          visibility,
        },
      });
      if (result.data?.createMarker) {
        setDirty(false);
        onSaved();
        onClose();
      }
    } else {
      // Only what this user changed: dragging the pin on the map while this
      // form was open, then saving a typo fix here, used to put the pin back
      // where it was when the form opened.
      const changed = changedFields(
        {
          name: mode.item.name,
          lat: mode.item.lat,
          lng: mode.item.lng,
          description: mode.item.description ?? null,
          entityId: mode.item.entityId ?? null,
          visibility: mode.item.visibility ?? "PUBLIC",
        },
        {
          name,
          lat,
          lng,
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
      const result = await updateMarker({
        input: { id: mode.item.id, ...changed },
      });
      if (result.data?.updateMarker) {
        setDirty(false);
        onSaved();
        onClose();
      }
    }
  }

  const formError =
    validationError ??
    formatGraphQLError(
      mode.mode === "create" ? createState.error : updateState.error,
    );

  return (
    <Form onSubmit={handleSubmit} onChange={() => setDirty(true)}>
      <FormError>{formError}</FormError>
      <FormField
        label={
          selectedEntityName ? "Name (defaults to the location's)" : "Name"
        }
        htmlFor="marker-name"
      >
        <Input
          id="marker-name"
          name="name"
          defaultValue={initialMarker?.name ?? ""}
          placeholder={selectedEntityName ?? undefined}
          maxLength={MAX_MAP_FEATURE_NAME_LENGTH}
          required={!selectedEntityName}
        />
      </FormField>
      <div className={styles.coords}>
        <FormField label="Latitude" htmlFor="marker-lat">
          <Input
            id="marker-lat"
            name="lat"
            type="number"
            step="any"
            defaultValue={initialMarker?.lat ?? 0}
            required
          />
        </FormField>
        <FormField label="Longitude" htmlFor="marker-lng">
          <Input
            id="marker-lng"
            name="lng"
            type="number"
            step="any"
            defaultValue={initialMarker?.lng ?? 0}
            required
          />
        </FormField>
      </div>
      <EntitySelectField
        campaignId={campaignId}
        id="marker-entity"
        name="entityId"
        defaultValue={initialMarker?.entityId}
        categories={LINKABLE_CATEGORIES}
        onChange={(entityId) => {
          setSelectedEntityId(entityId);
          // A Combobox pick fires no DOM change event, so the Form's
          // onChange never saw it and a relink closed without a prompt.
          setDirty(true);
        }}
        searchable
      />
      <MapVisibilityField
        id="marker-visibility"
        value={visibility}
        onChange={(value) => {
          setVisibility(value);
          setDirty(true);
        }}
        mapIsHidden={currentMapVisibility === "STORYTELLER"}
      />
      <FormField label="Description" htmlFor="marker-description">
        <Textarea
          id="marker-description"
          name="description"
          defaultValue={initialMarker?.description ?? ""}
          maxLength={MAX_MAP_FEATURE_DESCRIPTION_LENGTH}
          rows={3}
        />
      </FormField>
      <CancelSaveActions
        onCancel={onClose}
        busy={createState.fetching || updateState.fetching}
      />
    </Form>
  );
}
