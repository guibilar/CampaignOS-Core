import { forwardRef } from "react";
import type { InputHTMLAttributes, ReactNode } from "react";

import { cx } from "../../lib/cx";
import styles from "./Checkbox.module.css";

export type CheckboxVariant = "pill" | "row";

export interface CheckboxProps extends Omit<
  InputHTMLAttributes<HTMLInputElement>,
  "type"
> {
  label: ReactNode;
  // "pill" (default) is the bordered chip forms use, where a checkbox is one
  // of a handful of prominent choices. "row" is unadorned, for a dense list
  // of filters where a pill per line would be all chrome — the relationship
  // graph's type/group panels, which hand-rolled a bare checkbox rather than
  // use this component precisely because only the pill existed.
  variant?: CheckboxVariant;
  invalid?: boolean;
}

export const Checkbox = forwardRef<HTMLInputElement, CheckboxProps>(
  function Checkbox(
    { label, variant = "pill", invalid, className, ...rest },
    ref,
  ) {
    return (
      <label
        className={cx(styles[variant], invalid && styles.invalid, className)}
      >
        <input
          ref={ref}
          type="checkbox"
          aria-invalid={invalid || undefined}
          {...rest}
        />
        {label}
      </label>
    );
  },
);
