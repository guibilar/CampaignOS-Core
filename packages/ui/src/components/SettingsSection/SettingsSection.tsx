import type { ReactNode } from "react";

import { cx } from "../../lib/cx";
import styles from "./SettingsSection.module.css";

export interface SettingsSectionProps {
  // Optional because one settings card (the admin users table) is a bare
  // panel with no heading of its own — it should still be this card rather
  // than a fourth copy of the CSS.
  title?: string;
  // The card's lede paragraph, rendered between the heading and the content
  // with the measure-limited body treatment. Separate from children so the
  // content below it isn't constrained to the lede's 58ch.
  description?: ReactNode;
  children: ReactNode;
  className?: string;
}

// The bordered settings/admin card: AccountPage's four sections,
// ApiTokensSection and AdminUsersPage's panels each carried their own copy
// of this stylesheet (the second one even said so in a comment), which is
// exactly how they would eventually drift.
export function SettingsSection({
  title,
  description,
  children,
  className,
}: SettingsSectionProps) {
  return (
    <section className={cx(styles.section, className)}>
      {title ? <h2 className={styles.title}>{title}</h2> : null}
      {description ? <p className={styles.body}>{description}</p> : null}
      {children}
    </section>
  );
}
