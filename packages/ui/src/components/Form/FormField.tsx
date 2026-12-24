import { cloneElement, isValidElement } from "react";
import type { ReactElement, ReactNode } from "react";

import { cx } from "../../lib/cx";
import { Label } from "./Label";
import styles from "./FormField.module.css";

export interface FormFieldProps {
  label: string;
  htmlFor: string;
  error?: string;
  // Lets a caller make one field the flexible one in a full-height form —
  // e.g. the note editor growing to fill its window.
  className?: string;
  children: ReactNode;
}

export function FormField({
  label,
  htmlFor,
  error,
  className,
  children,
}: FormFieldProps) {
  const errorId = error ? `${htmlFor}-error` : undefined;
  // Wire the control to its error message. role="alert" announces the error
  // when it appears, but a screen-reader user tabbing back to the field later
  // hears nothing without aria-describedby — so when the field's content is a
  // single element (an Input/Textarea/Select, the overwhelmingly common
  // shape), attach it directly. Multi-element children (control + hint text)
  // keep their own wiring. A child that already points at a hint gets the
  // error appended rather than skipped, so it isn't left describing only the
  // hint while the error goes unread.
  let content = children;
  if (errorId && isValidElement(children)) {
    const props = children.props as Record<string, unknown>;
    const existing = (props["aria-describedby"] as string | undefined)?.trim();
    const describedBy =
      existing && !existing.split(/\s+/).includes(errorId)
        ? `${existing} ${errorId}`
        : (existing ?? errorId);
    content = cloneElement(children as ReactElement<Record<string, unknown>>, {
      "aria-describedby": describedBy,
      "aria-invalid": props["aria-invalid"] ?? props["invalid"] ?? true,
    });
  }
  return (
    <div className={cx(styles.field, className)}>
      <Label htmlFor={htmlFor}>{label}</Label>
      {content}
      {error ? (
        <p role="alert" id={errorId} className={styles.error}>
          {error}
        </p>
      ) : null}
    </div>
  );
}
