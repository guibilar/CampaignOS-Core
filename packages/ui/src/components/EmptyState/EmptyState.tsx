import type { HTMLAttributes, ReactNode } from "react";

import { cx } from "../../lib/cx";
import styles from "./EmptyState.module.css";

export type EmptyStateVariant = "inline" | "panel";

export interface EmptyStateProps extends Omit<
  HTMLAttributes<HTMLDivElement>,
  "title"
> {
  // "inline" (default) is the muted one-liner a list shows when a filter
  // matched nothing. "panel" is the centred block a whole empty view shows,
  // usually with a title and something to click.
  variant?: EmptyStateVariant;
  title?: ReactNode;
  action?: ReactNode;
  children?: ReactNode;
}

export function EmptyState({
  variant = "inline",
  title,
  action,
  children,
  className,
  ...rest
}: EmptyStateProps) {
  if (variant === "inline") {
    // A plain paragraph, because that's all it is — the point of routing it
    // through here is that the muted styling stops being retyped in a dozen
    // stylesheets with a different padding each time.
    return (
      <p className={cx(styles.inline, className)} {...rest}>
        {title}
        {children}
      </p>
    );
  }

  return (
    <div className={cx(styles.panel, className)} {...rest}>
      {title ? <p className={styles.panelTitle}>{title}</p> : null}
      {children ? <div className={styles.panelBody}>{children}</div> : null}
      {action}
    </div>
  );
}
