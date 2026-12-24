import type { ReactNode } from "react";

import { Button } from "../Button/Button";
import { FormActions } from "./FormActions";

export interface CancelSaveActionsProps {
  onCancel: () => void;
  // The in-flight mutation state — disables Save while a save is pending.
  busy?: boolean;
  // Extra Save-disabling condition beyond busy (e.g. a validation guard).
  saveDisabled?: boolean;
  saveLabel?: string;
  cancelLabel?: string;
  // Extra actions rendered before the Cancel/Save pair — the position the
  // existing forms give them (e.g. TerritoryFormWindow's delete and
  // edit-shape buttons).
  children?: ReactNode;
}

// The Cancel/Save pair every form window ends with, so the pair stops being
// retyped per form. Save is type="submit": the enclosing <Form>'s onSubmit
// carries the save handler.
export function CancelSaveActions({
  onCancel,
  busy,
  saveDisabled,
  saveLabel = "Save",
  cancelLabel = "Cancel",
  children,
}: CancelSaveActionsProps) {
  return (
    <FormActions>
      {children}
      <Button type="button" variant="secondary" onClick={onCancel}>
        {cancelLabel}
      </Button>
      <Button type="submit" disabled={busy || saveDisabled}>
        {saveLabel}
      </Button>
    </FormActions>
  );
}
