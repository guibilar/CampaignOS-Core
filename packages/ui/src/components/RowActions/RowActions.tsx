import type { ReactNode } from "react";

import { cx } from "../../lib/cx";
import styles from "./RowActions.module.css";

export interface RowActionsProps {
  // Keeps the strip visible regardless of hover — a pending delete
  // confirmation must never hide mid-interaction.
  pinned?: boolean;
  children: ReactNode;
  className?: string;
}

// The hover/focus-revealed action strip a list row carries. Stays out of the
// way until the row is pointed at or focused, so a long list reads as content
// rather than a wall of buttons; remains in the DOM for screen readers; is
// always visible where there is no hover to reveal against (touch).
//
// The reveal is keyed on the nearest ancestor carrying data-row-actions-host —
// a CSS module here cannot name the consumer's row class, so the consumer
// marks its row element with that attribute instead.
export function RowActions({ pinned, children, className }: RowActionsProps) {
  return (
    <div className={cx(styles.actions, pinned && styles.pinned, className)}>
      {children}
    </div>
  );
}
