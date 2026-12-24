import { forwardRef } from "react";
import type { SelectHTMLAttributes } from "react";

import { cx } from "../../lib/cx";
import { isInvalidField } from "../../lib/invalidState";
import styles from "./Select.module.css";

export interface SelectProps extends SelectHTMLAttributes<HTMLSelectElement> {
  invalid?: boolean;
}

export const Select = forwardRef<HTMLSelectElement, SelectProps>(
  function Select({ invalid, className, ...rest }, ref) {
    const invalidState = isInvalidField(invalid, rest["aria-invalid"]);
    return (
      <select
        ref={ref}
        className={cx(styles.select, invalidState && styles.invalid, className)}
        {...rest}
        aria-invalid={invalidState || undefined}
      />
    );
  },
);
