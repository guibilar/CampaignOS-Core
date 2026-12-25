import { useState } from "react";
import { Button, FormActions, FormError, Modal } from "@campaignos/ui";

import { buildNoteMoveRoot, NOTES_NODE_ID } from "../../lib/noteExplorerSource";
import type { ExplorerNoteRow } from "../../lib/noteExplorerSource";
import { ExplorerTree } from "./ExplorerTree";
import styles from "../ExplorerWindow.module.css";

export interface ExplorerMoveDialogProps {
  /** The note being moved — its name is the question the dialog asks. */
  noteTitle: string;
  /** Where it is now, so "move" to the same place can be refused. */
  currentParentId: string | null;
  /**
   * Filed under a parent the viewer can't see: currentParentId reads null,
   * but the note isn't at the root, so picking the root is a real move.
   */
  hasHiddenParent?: boolean;
  /**
   * The notes it may legally be filed under: everything except itself and its
   * own descendants. See noteMoveTargets — the server checks this too.
   */
  targets: ExplorerNoteRow[];
  error?: string | null;
  saving?: boolean;
  onCancel: () => void;
  onConfirm: (parentNoteId: string | null) => void;
}

/**
 * The folder picker behind "Move to…".
 *
 * Renders the same `ExplorerTree` the window does rather than a bespoke list,
 * so the hierarchy is picked from in the shape it is browsed in — and picking
 * the "Notes" root means the top level, which is the only way to un-file a
 * note that the app has ever had.
 */
export function ExplorerMoveDialog({
  noteTitle,
  currentParentId,
  hasHiddenParent = false,
  targets,
  error,
  saving,
  onCancel,
  onConfirm,
}: ExplorerMoveDialogProps) {
  const [selectedId, setSelectedId] = useState(
    currentParentId ? `${NOTES_NODE_ID}:${currentParentId}` : NOTES_NODE_ID,
  );
  // Folded state is local and starts empty: a picker you have to unfold is a
  // picker, and this one is open for a single decision.
  const [collapsed, setCollapsed] = useState<Set<string>>(() => new Set());

  // The root is "Notes" itself, which is what un-filing a note means. Every
  // target is a folder here, including the childless ones the browse tree
  // shows only as items: a destination you cannot pick is not a destination.
  const root = buildNoteMoveRoot(targets);
  const pickedParentId =
    selectedId === NOTES_NODE_ID
      ? null
      : selectedId.slice(NOTES_NODE_ID.length + 1);
  const unchanged =
    pickedParentId === currentParentId &&
    !(pickedParentId === null && hasHiddenParent);

  return (
    <Modal open onClose={onCancel}>
      <h2>Move note</h2>
      <p>
        File <strong>{noteTitle}</strong> under:
      </p>
      <div className={styles.movePicker}>
        <ExplorerTree
          roots={[root]}
          selectedId={selectedId}
          onSelect={setSelectedId}
          label="Move destination"
          collapsed={collapsed}
          onCollapsedChange={setCollapsed}
        />
      </div>
      {error ? <FormError>{error}</FormError> : null}
      <FormActions>
        <Button
          type="button"
          variant="secondary"
          disabled={saving}
          onClick={onCancel}
        >
          Cancel
        </Button>
        <Button
          type="button"
          disabled={saving || unchanged}
          onClick={() => onConfirm(pickedParentId)}
        >
          Move
        </Button>
      </FormActions>
    </Modal>
  );
}
