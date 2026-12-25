import { useState } from "react";
import { useMutation } from "urql";
import { Save, Trash2 } from "lucide-react";
import {
  Button,
  FormActions,
  FormError,
  IconButton,
  Modal,
} from "@campaignos/ui";

import { DeleteEntityDocument } from "../../gql/graphql";
import { useDesktopWindows } from "../../lib/DesktopWindowsContext";
import { formatGraphQLError } from "../../lib/graphqlError";
import { useWindowTitleBarAction } from "../../lib/WindowChromeContext";
import type { BroadcastableMember } from "../../lib/broadcastTarget";
import { ForceOpenEntityAction } from "../ForceOpenEntityAction";
import type { EntitySummary } from "./types";

// Registers the "open for player(s)" trigger AND (for any entity with a
// character sheet) a Save action into the enclosing window's titlebar
// (Window.titleBarActions, via WindowChromeContext) instead of rendering
// either as tab content — a window-level action shouldn't disappear just
// because the Storyteller switched to the Relationships or Notes tab, and a
// Save action reachable from the titlebar means saving a long sheet (Skills'
// ~50 rows, Backstory's six textareas) never requires scrolling to find the
// sheet's own Save button. The Save icon is always present (not only once
// dirty) so its position doesn't shift around as edits are made — it's
// simply disabled until there's something to save.
export function EntityTitleBarAction({
  campaignId,
  entity,
  members,
  isWriter,
  hasCharacterSheet,
  sheetDirty,
  onSaveSheet,
}: {
  campaignId: string;
  entity: EntitySummary;
  members: BroadcastableMember[];
  // False when this renders for a player who owns the entity (their own PC):
  // they get the sheet Save affordance, never force-open or delete.
  isWriter: boolean;
  hasCharacterSheet: boolean;
  sheetDirty: boolean;
  onSaveSheet: () => Promise<void>;
}) {
  const [savingSheet, setSavingSheet] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [confirmingDelete, setConfirmingDelete] = useState(false);
  const [deleteState, deleteEntity] = useMutation(DeleteEntityDocument);
  const { closeWindow } = useDesktopWindows();

  async function handleSaveSheet() {
    setSavingSheet(true);
    setSaveError(null);
    try {
      await onSaveSheet();
    } catch (cause) {
      // The sheet shows its own error, but on the Overview tab — this button
      // is reachable from every tab.
      setSaveError(
        cause instanceof Error && cause.message
          ? cause.message
          : "Couldn't save the sheet.",
      );
    } finally {
      setSavingSheet(false);
    }
  }

  // deleteEntity is a soft delete server-side (Entity.deletedAt). Because it
  // is soft, the schema's ON DELETE CASCADE never runs, so the service also
  // clears the relationships, tags, note links and event participations that
  // referenced the entity — otherwise they would linger as edges to a node
  // that no longer resolves. Closing this window afterwards is part of the
  // action: what it was showing no longer exists.
  async function handleDelete() {
    const result = await deleteEntity({ id: entity.id });
    if (result.data?.deleteEntity) {
      setConfirmingDelete(false);
      closeWindow(`entity:${entity.id}`);
    }
  }

  useWindowTitleBarAction(
    <>
      {isWriter ? (
        <ForceOpenEntityAction
          campaignId={campaignId}
          entityId={entity.id}
          members={members}
          idPrefix={`entity-window-${entity.id}`}
        />
      ) : null}
      {hasCharacterSheet ? (
        <IconButton
          icon={Save}
          label="Save sheet"
          disabled={!sheetDirty || savingSheet}
          onClick={handleSaveSheet}
        />
      ) : null}
      {isWriter ? (
        <IconButton
          icon={Trash2}
          label="Delete entity"
          disabled={deleteState.fetching}
          onClick={() => setConfirmingDelete(true)}
        />
      ) : null}
    </>,
  );

  // Rendered here rather than inside the registered titlebar node: that node
  // lives in the Window's own chrome, and a <dialog> nested in it would be
  // unmounted the moment the action re-registers mid-delete. Mounted only
  // while confirming — a closed <dialog> still keeps its contents in the
  // document, so leaving it mounted would put a second copy of the entity's
  // name in the window at all times.
  if (!confirmingDelete) {
    return saveError ? <FormError>{saveError}</FormError> : null;
  }

  return (
    <Modal open onClose={() => setConfirmingDelete(false)}>
      <h2>Delete entity</h2>
      <p>
        Delete <strong>{entity.name}</strong>? Its relationships, tags and event
        appearances go with it, and notes that link to it lose the link. Map
        markers and past dice rolls are kept, no longer attached to anything.
      </p>
      {deleteState.error ? (
        <FormError>{formatGraphQLError(deleteState.error)}</FormError>
      ) : null}
      <FormActions>
        <Button
          type="button"
          variant="secondary"
          onClick={() => setConfirmingDelete(false)}
        >
          Cancel
        </Button>
        <Button
          type="button"
          variant="destructive"
          disabled={deleteState.fetching}
          onClick={handleDelete}
        >
          Delete
        </Button>
      </FormActions>
    </Modal>
  );
}
