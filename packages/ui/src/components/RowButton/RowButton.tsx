import { forwardRef } from "react";
import type { ButtonHTMLAttributes } from "react";

import { cx } from "../../lib/cx";
import styles from "./RowButton.module.css";

export type RowButtonDensity = "compact" | "comfortable";

export interface RowButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  // "comfortable" gives the taller target a touch surface needs; the desktop
  // shell uses "compact" (the default).
  density?: RowButtonDensity;
}

// A whole list row that happens to be clickable: full width, transparent
// until hovered, text aligned left. A <button> rather than a div with an
// onClick, so it's tabbable and fires on Enter/Space for free — which is
// what the hand-rolled copies of this were each re-deriving, along with the
// four-line appearance reset a <button> needs before it stops looking like
// one.
export const RowButton = forwardRef<HTMLButtonElement, RowButtonProps>(
  function RowButton(
    { density = "compact", className, type = "button", ...rest },
    ref,
  ) {
    return (
      <button
        ref={ref}
        type={type}
        className={cx(styles.row, styles[density], className)}
        {...rest}
      />
    );
  },
);
