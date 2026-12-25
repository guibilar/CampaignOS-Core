import type { FormEvent } from "react";
import { useState } from "react";
import { useMutation } from "urql";
import {
  DestructiveConfirmActions,
  Form,
  FormError,
  FormField,
  Input,
  Select,
} from "@campaignos/ui";

import {
  CreateMapDocument,
  DeleteMapDocument,
  RenameMapDocument,
  SetMapVisibilityDocument,
} from "../gql/graphql";
import type { MapVisibility } from "../gql/graphql";
import type { AddEditMode } from "../hooks/useAddEditWindow";
import { useAllMarkers } from "../hooks/useAllMarkers";
import { useAllTerritories } from "../hooks/useAllTerritories";
import { useLatestError } from "../hooks/useLatestError";
import { formatGraphQLError } from "../lib/graphqlError";
import {
  isHiddenFromPlayers,
  MAP_VISIBILITY_OPTIONS,
} from "../lib/mapVisibility";
import {
  useWindowChromeSync,
  useWindowUnsavedChanges,
} from "../lib/WindowChromeContext";
import { MAX_MAP_NAME_LENGTH } from "../lib/mapFieldLimits";

export interface MapRow {
  id: string;
  campaignId: string;
  name: string;
  imageUrl?: string | null;
  imageFileName?: string | null;
  imageWidth?: number | null;
  imageHeight?: number | null;
  visibility?: MapVisibility | null;
}

export interface MapFormWindowProps {
  campaignId: string;
  mode: AddEditMode<MapRow>;
  onSaved: () => void;
  onDeleted: () => void;
  onClose: () => void;
}

// The Add/Edit form content for one of a campaign's maps — opened via
// useAddEditWindow, same pattern as MarkerFormWindow/TerritoryFormWindow.
// Deleting a map cascades every marker/territory placed on it, so that
// action gets an explicit confirm step (mirrors ManageCampaignModal's
// archive confirmation) rather than firing on the first click.
export function MapFormWindow({
  campaignId,
  mode,
  onSaved,
  onDeleted,
  onClose,
}: MapFormWindowProps) {
  const [createState, createMap] = useMutation(CreateMapDocument);
  const [renameState, renameMap] = useMutation(RenameMapDocument);
  const [visibilityState, setMapVisibility] = useMutation(
    SetMapVisibilityDocument,
  );
  const [deleteState, deleteMap] = useMutation(DeleteMapDocument);
  const [confirmingDelete, setConfirmingDelete] = useState(false);
  const [dirty, setDirty] = useState(false);
  useWindowUnsavedChanges(dirty);

  useWindowChromeSync(
    createState.fetching ||
      renameState.fetching ||
      visibilityState.fetching ||
      deleteState.fetching,
  );

  const initialName = mode.mode === "edit" ? mode.item.name : "";
  const initialVisibility: MapVisibility =
    mode.mode === "edit" ? (mode.item.visibility ?? "PUBLIC") : "PUBLIC";
  const [visibilityDraft, setVisibilityDraft] = useState(initialVisibility);

  // Revealing a map reveals what is drawn on it, except anything set to
  // Storyteller only on its own. Counted so the writer is told before saving
  // rather than after players find the map half-empty. Only read when it can
  // matter — a hidden map being edited — and normally served from the cache
  // the Maps window already holds for the map on screen.
  const revealing =
    mode.mode === "edit" &&
    isHiddenFromPlayers(initialVisibility) &&
    visibilityDraft === "PUBLIC";
  const editedMapId = mode.mode === "edit" ? mode.item.id : "";
  const [{ data: markersData }] = useAllMarkers({
    campaignId,
    mapId: editedMapId,
    pause: !revealing,
  });
  const [{ data: territoriesData }] = useAllTerritories({
    campaignId,
    mapId: editedMapId,
    pause: !revealing,
  });
  const stillHiddenCount = revealing
    ? (markersData?.markers ?? []).filter((marker) =>
        isHiddenFromPlayers(marker.visibility),
      ).length +
      (territoriesData?.territories ?? []).filter((territory) =>
        isHiddenFromPlayers(territory.visibility),
      ).length
    : 0;

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();

    const form = event.currentTarget;
    const data = new FormData(form);
    const name = String(data.get("name") ?? "").trim();
    const visibility = String(
      data.get("visibility") ?? "PUBLIC",
    ) as MapVisibility;

    if (!name) {
      return;
    }

    if (mode.mode === "create") {
      const result = await createMap({ campaignId, name, visibility });
      if (result.data?.createMap) {
        setDirty(false);
        onSaved();
        onClose();
      }
      return;
    }

    // Two mutations, each sent only when its field changed, so saving a
    // rename can't re-hide a map someone else just revealed (and vice versa).
    if (name !== mode.item.name.trim()) {
      const result = await renameMap({ id: mode.item.id, name });
      if (!result.data?.renameMap) {
        return;
      }
    }
    if (visibility !== initialVisibility) {
      const result = await setMapVisibility({ id: mode.item.id, visibility });
      if (!result.data?.setMapVisibility) {
        return;
      }
    }
    setDirty(false);
    onSaved();
    onClose();
  }

  async function handleDelete() {
    if (mode.mode !== "edit") {
      return;
    }
    const result = await deleteMap({ id: mode.item.id });
    if (result.data?.deleteMap) {
      setDirty(false);
      onDeleted();
      onClose();
    }
  }

  const latestError = useLatestError(
    createState.error,
    renameState.error,
    visibilityState.error,
    deleteState.error,
  );
  const formError = formatGraphQLError(latestError);

  return (
    <Form onSubmit={handleSubmit} onChange={() => setDirty(true)}>
      <FormError>{formError}</FormError>
      <FormField label="Name" htmlFor="map-name">
        <Input
          id="map-name"
          name="name"
          defaultValue={initialName}
          placeholder="e.g. Overworld, Dungeon Level 2"
          maxLength={MAX_MAP_NAME_LENGTH}
          required
        />
      </FormField>
      <FormField label="Visibility" htmlFor="map-visibility">
        <Select
          id="map-visibility"
          name="visibility"
          value={visibilityDraft}
          onChange={(event) =>
            setVisibilityDraft(event.target.value as MapVisibility)
          }
          aria-describedby={
            stillHiddenCount > 0 ? "map-visibility-hint" : undefined
          }
        >
          {MAP_VISIBILITY_OPTIONS.map(([value, label]) => (
            <option key={value} value={value}>
              {label}
            </option>
          ))}
        </Select>
        {stillHiddenCount > 0 ? (
          <small id="map-visibility-hint">
            {stillHiddenCount === 1
              ? "1 pin or territory on this map is set to Storyteller only and will stay hidden from players."
              : `${stillHiddenCount} pins and territories on this map are set to Storyteller only and will stay hidden from players.`}
          </small>
        ) : null}
      </FormField>
      <DestructiveConfirmActions
        canDelete={mode.mode === "edit"}
        confirming={confirmingDelete}
        onConfirmingChange={setConfirmingDelete}
        prompt="Delete this map? Its markers and territories go with it. This can't be undone."
        deleteLabel="Delete map"
        onDelete={handleDelete}
        deleting={deleteState.fetching}
        onCancel={onClose}
        saveDisabled={
          createState.fetching ||
          renameState.fetching ||
          visibilityState.fetching
        }
      />
    </Form>
  );
}
