import type { HTMLAttributes } from "react";
import { cx } from "@campaignos/ui";

import styles from "./SectionLabel.module.css";

export interface SectionLabelProps extends HTMLAttributes<HTMLElement> {
  // NoteViewWindow's labels head real document sections, so they stay
  // headings; the menu/list callers are labelling groups of controls, where
  // a heading level would be noise.
  as?: "p" | "h3";
}

// The small-caps section label StartMenu, MobileHome, EntityBrowserSections
// and NoteViewWindow each carried a `.sectionLabel` copy of.
export function SectionLabel({
  as: Tag = "p",
  className,
  ...rest
}: SectionLabelProps) {
  return <Tag className={cx(styles.sectionLabel, className)} {...rest} />;
}
