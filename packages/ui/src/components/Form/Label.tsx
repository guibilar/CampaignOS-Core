import { forwardRef } from "react";
import type { LabelHTMLAttributes } from "react";

import { cx } from "../../lib/cx";
import styles from "./Label.module.css";

export type LabelProps = LabelHTMLAttributes<HTMLLabelElement>;

export const Label = forwardRef<HTMLLabelElement, LabelProps>(function Label(
  { className, ...rest },
  ref,
) {
  // Generic pass-through primitive: association is the call site's job —
  // FormField wires htmlFor/id, and bare uses wrap their control as a child.
  // The rule can't see either from here.
  // eslint-disable-next-line jsx-a11y/label-has-associated-control
  return <label ref={ref} className={cx(styles.label, className)} {...rest} />;
});
