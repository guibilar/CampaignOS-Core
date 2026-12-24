import type { HTMLAttributes } from "react";

import { cx } from "../../lib/cx";
import styles from "./VisuallyHidden.module.css";

export type VisuallyHiddenProps = HTMLAttributes<HTMLSpanElement>;

// Present in the accessibility tree, absent from the page. The standard
// sr-only recipe (same one Window's loading announcement uses); a component
// rather than a shared class because CSS Modules can't share a class across
// files, which is how three copies of the recipe grew in apps/web.
export function VisuallyHidden({ className, ...rest }: VisuallyHiddenProps) {
  return <span className={cx(styles.root, className)} {...rest} />;
}
