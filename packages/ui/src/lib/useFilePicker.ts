import { useCallback, useRef } from "react";
import type { ChangeEvent, InputHTMLAttributes, RefObject } from "react";

export interface UseFilePickerOptions {
  onFileSelected: (file: File) => void;
  accept?: string;
  // Names the hidden input. It's display:none and never focusable, so this
  // isn't doing a11y work — it's a stable handle for tests, which can't click
  // through to an OS file dialog and have to drive the input directly.
  inputLabel?: string;
}

export interface FilePicker {
  // Spread onto a hidden <input type="file"> the caller renders. It has to be
  // in the DOM — a detached input can't open the OS dialog in every browser.
  inputProps: InputHTMLAttributes<HTMLInputElement> & {
    ref: RefObject<HTMLInputElement | null>;
    type: "file";
  };
  open: () => void;
}

// The plumbing behind FilePickerButton, exposed separately because not every
// trigger is a button: the map window opens its picker from an overflow-menu
// row and the entity window from an icon overlay on the portrait. Both used
// to hand-roll the ref + hidden input + click(), which is exactly what this
// removes.
export function useFilePicker({
  onFileSelected,
  accept,
  inputLabel,
}: UseFilePickerOptions): FilePicker {
  const ref = useRef<HTMLInputElement>(null);

  const handleChange = useCallback(
    (event: ChangeEvent<HTMLInputElement>) => {
      const file = event.target.files?.[0];
      // Cleared before the callback runs: picking the same file twice in a
      // row has to fire again (the user may have fixed it on disk), and the
      // callback may start an upload we don't want to race.
      event.target.value = "";
      if (file) {
        onFileSelected(file);
      }
    },
    [onFileSelected],
  );

  return {
    inputProps: {
      ref,
      type: "file",
      accept,
      "aria-label": inputLabel,
      onChange: handleChange,
      // Inline rather than a class so a caller doesn't need to import a
      // stylesheet to hide an input that should never be visible.
      style: { display: "none" },
    },
    open: useCallback(() => ref.current?.click(), []),
  };
}
