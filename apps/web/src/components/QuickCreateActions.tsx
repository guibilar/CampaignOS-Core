import { Plus } from "lucide-react";
import { Icon } from "@campaignos/ui";

import styles from "./QuickCreateActions.module.css";

export interface QuickCreateActionsProps {
  // Each is offered only when passed: New Entity is a writer action, New
  // Note is anyone with CREATE_NOTE while notes are enabled.
  onCreateEntity?: () => void;
  onCreateNote?: () => void;
  // "comfortable" is MobileHome's taller touch target; the desktop start
  // menu uses "compact" (the default) — same convention as
  // EntityBrowserSections/RowButton.
  density?: "compact" | "comfortable";
}

// The New Entity / New Note pair StartMenu and MobileHome both lead with,
// each shown only when its callback is passed (the callers gate them).
export function QuickCreateActions({
  onCreateEntity,
  onCreateNote,
  density = "compact",
}: QuickCreateActionsProps) {
  return (
    <div className={styles.quickActions} data-density={density}>
      {onCreateEntity ? (
        <button
          type="button"
          className={styles.quickAction}
          onClick={onCreateEntity}
        >
          <Icon icon={Plus} size={18} aria-hidden="true" />
          New Entity
        </button>
      ) : null}
      {onCreateNote ? (
        <button
          type="button"
          className={styles.quickAction}
          onClick={onCreateNote}
        >
          <Icon icon={Plus} size={18} aria-hidden="true" />
          New Note
        </button>
      ) : null}
    </div>
  );
}
