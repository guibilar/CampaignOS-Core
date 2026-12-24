import { useState } from "react";
import { Input } from "@campaignos/ui";

import styles from "../ExplorerWindow.module.css";

export interface ExplorerRenameFieldProps {
  name: string;
  onSubmit: (name: string) => void;
  onCancel: () => void;
}

/**
 * The in-place rename field a row turns into.
 *
 * Commits on Enter and on blur, abandons on Escape — the three keys anyone who
 * has renamed a file expects, in that order of importance. An empty or
 * unchanged name cancels rather than sending a mutation that would either fail
 * or do nothing.
 *
 * Its own component so the draft lives and dies with the field: keeping it in
 * the shell would mean clearing it by hand on every commit, cancel, folder
 * change and refetch, and one of those would eventually be missed.
 */
export function ExplorerRenameField({
  name,
  onSubmit,
  onCancel,
}: ExplorerRenameFieldProps) {
  const [draft, setDraft] = useState(name);

  function commit() {
    const trimmed = draft.trim();
    if (!trimmed || trimmed === name) {
      onCancel();
      return;
    }
    onSubmit(trimmed);
  }

  return (
    <Input
      // The row it replaces was just clicked or picked from a menu, so this is
      // focus following an explicit action rather than stealing it.
      autoFocus
      className={styles.renameField}
      aria-label={`Rename ${name}`}
      value={draft}
      onChange={(event) => setDraft(event.target.value)}
      onKeyDown={(event) => {
        // The pane above is a roving-tabindex composite whose arrow keys move
        // between rows: inside a text field they belong to the caret.
        event.stopPropagation();
        if (event.key === "Enter") {
          event.preventDefault();
          commit();
        } else if (event.key === "Escape") {
          event.preventDefault();
          onCancel();
        }
      }}
      onBlur={commit}
      // The row underneath opens the item on click.
      onClick={(event) => event.stopPropagation()}
    />
  );
}
