import type { ReactNode } from "react";

import { Button } from "../Button/Button";
import type { ButtonVariant } from "../Button/Button";
import { useFilePicker } from "../../lib/useFilePicker";

export interface FilePickerButtonProps {
  // Fired with the chosen file. The input is reset first, so picking the same
  // file twice in a row still fires — without that, re-selecting a file the
  // user just corrected on disk looks like a dead button.
  onFileSelected: (file: File) => void;
  accept?: string;
  // Forwarded to the hidden input — see useFilePicker's own note on why.
  inputLabel?: string;
  children: ReactNode;
  variant?: ButtonVariant;
  disabled?: boolean;
  className?: string;
}

// A visible button that opens the OS file picker. A bare <input type="file">
// can't be styled, so every call site was hiding one, holding a ref to it,
// and wiring a sibling button to .click() it — the same three pieces over and
// over, each with its own `display: none` rule. For a trigger that isn't a
// Button (an overflow-menu row, an icon overlay), use useFilePicker directly.
export function FilePickerButton({
  onFileSelected,
  accept,
  inputLabel,
  children,
  variant = "secondary",
  disabled,
  className,
}: FilePickerButtonProps) {
  const { inputProps, open } = useFilePicker({
    onFileSelected,
    accept,
    inputLabel,
  });

  return (
    <>
      <input {...inputProps} />
      <Button
        variant={variant}
        disabled={disabled}
        className={className}
        onClick={open}
      >
        {children}
      </Button>
    </>
  );
}
