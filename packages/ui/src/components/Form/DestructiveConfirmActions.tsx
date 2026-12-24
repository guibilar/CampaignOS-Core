import type { ReactNode } from "react";
import { Trash2 } from "lucide-react";

import { Button } from "../Button/Button";
import { IconButton } from "../IconButton/IconButton";
import { FormActions } from "./FormActions";
import { FormError } from "./FormError";

export interface DestructiveConfirmActionsProps {
  // Whether the delete affordance is offered at all (edit mode, and the
  // caller has something to delete).
  canDelete: boolean;
  confirming: boolean;
  onConfirmingChange: (confirming: boolean) => void;
  // The "are you sure" copy shown while confirming — spell out what is lost.
  prompt: ReactNode;
  deleteLabel: string;
  onDelete: () => void;
  // Disables "Confirm delete" while the delete mutation is in flight.
  deleting?: boolean;
  // Some callers also disable the arming trash button while deleting.
  armDisabled?: boolean;
  onCancel: () => void;
  // Disables Save (in-flight save mutation, validation guards).
  saveDisabled?: boolean;
}

// A form's action row where delete needs a second click to mean it: a trash
// button arms the confirmation, which replaces Cancel/Save with an explicit
// prompt plus a "Never mind"/"Confirm delete" pair — so a slip of the mouse
// can't destroy anything, and the destructive path never shares the row with
// the save path.
export function DestructiveConfirmActions({
  canDelete,
  confirming,
  onConfirmingChange,
  prompt,
  deleteLabel,
  onDelete,
  deleting,
  armDisabled,
  onCancel,
  saveDisabled,
}: DestructiveConfirmActionsProps) {
  return (
    <>
      {canDelete && confirming ? <FormError>{prompt}</FormError> : null}
      <FormActions>
        {canDelete ? (
          confirming ? (
            <>
              <Button
                type="button"
                variant="secondary"
                onClick={() => onConfirmingChange(false)}
              >
                Never mind
              </Button>
              <Button
                type="button"
                variant="destructive"
                disabled={deleting}
                onClick={onDelete}
              >
                Confirm delete
              </Button>
            </>
          ) : (
            <IconButton
              icon={Trash2}
              label={deleteLabel}
              variant="danger"
              disabled={armDisabled}
              onClick={() => onConfirmingChange(true)}
            />
          )
        ) : null}
        {!confirming ? (
          <>
            <Button type="button" variant="secondary" onClick={onCancel}>
              Cancel
            </Button>
            <Button type="submit" disabled={saveDisabled}>
              Save
            </Button>
          </>
        ) : null}
      </FormActions>
    </>
  );
}
