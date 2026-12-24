import { forwardRef } from "react";
import type { InputHTMLAttributes } from "react";

import { cx } from "../../lib/cx";
import { isInvalidField } from "../../lib/invalidState";
import styles from "./Input.module.css";

export interface InputProps extends InputHTMLAttributes<HTMLInputElement> {
  invalid?: boolean;
}

export const Input = forwardRef<HTMLInputElement, InputProps>(function Input(
  { invalid, className, ...rest },
  ref,
) {
  const invalidState = isInvalidField(invalid, rest["aria-invalid"]);
  return (
    <input
      ref={ref}
      className={cx(styles.input, invalidState && styles.invalid, className)}
      {...rest}
      aria-invalid={invalidState || undefined}
    />
  );
});
