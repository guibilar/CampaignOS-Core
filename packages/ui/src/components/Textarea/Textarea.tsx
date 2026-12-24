import { forwardRef } from "react";
import type { TextareaHTMLAttributes } from "react";

import { cx } from "../../lib/cx";
import { isInvalidField } from "../../lib/invalidState";
import styles from "./Textarea.module.css";

export interface TextareaProps extends TextareaHTMLAttributes<HTMLTextAreaElement> {
  invalid?: boolean;
}

export const Textarea = forwardRef<HTMLTextAreaElement, TextareaProps>(
  function Textarea({ invalid, className, ...rest }, ref) {
    const invalidState = isInvalidField(invalid, rest["aria-invalid"]);
    return (
      <textarea
        ref={ref}
        className={cx(
          styles.textarea,
          invalidState && styles.invalid,
          className,
        )}
        {...rest}
        aria-invalid={invalidState || undefined}
      />
    );
  },
);
