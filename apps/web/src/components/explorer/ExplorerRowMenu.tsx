import { FolderInput, Pencil, Trash2 } from "lucide-react";
import { OverflowMenu, OverflowMenuItem, RowActions } from "@campaignos/ui";

import type { ExplorerItem } from "./explorerTypes";
import styles from "../ExplorerWindow.module.css";

/**
 * The attribute the pane's keyboard path looks the trigger up by.
 *
 * Same trick `useRovingTabIndex` uses to move focus without a ref per item:
 * the row is found from the container, and the control inside it by
 * attribute. Exported so the two sides cannot drift.
 */
export const ROW_MENU_TRIGGER_ATTR = "data-row-menu-trigger";

export interface ExplorerRowMenuProps {
  item: ExplorerItem;
}

/**
 * The per-row Rename / Move to… / Delete menu.
 *
 * One trigger rather than three buttons, and the trigger is **out of the tab
 * order**: the content pane is a roving-tabindex composite that is one tab
 * stop for the whole list, and a focusable control per row would make it sixty
 * stops in a large campaign — the exact regression the keyboard work removed.
 * The keyboard path is the context-menu key, which the pane turns into a click
 * on this trigger.
 *
 * An item carrying none of the three handlers renders nothing: the absence of
 * a handler is how the window says "this viewer may not edit this row", so
 * neither this component nor the shell has to know anything about roles.
 */
export function ExplorerRowMenu({ item }: ExplorerRowMenuProps) {
  if (!item.onRename && !item.onMove && !item.onDelete) {
    return null;
  }

  return (
    <RowActions className={styles.rowMenu}>
      <span {...{ [ROW_MENU_TRIGGER_ATTR]: true }}>
        <OverflowMenu
          label={`Actions for ${item.name}`}
          // See the class comment: the pane owns its own tab order.
          triggerTabIndex={-1}
        >
          {(close) => (
            <>
              {item.onRename ? (
                <OverflowMenuItem
                  icon={Pencil}
                  onClick={() => {
                    close();
                    item.onRename?.();
                  }}
                >
                  Rename
                </OverflowMenuItem>
              ) : null}
              {item.onMove ? (
                <OverflowMenuItem
                  icon={FolderInput}
                  onClick={() => {
                    close();
                    item.onMove?.();
                  }}
                >
                  Move to…
                </OverflowMenuItem>
              ) : null}
              {item.onDelete ? (
                <OverflowMenuItem
                  icon={Trash2}
                  onClick={() => {
                    close();
                    item.onDelete?.();
                  }}
                >
                  Delete
                </OverflowMenuItem>
              ) : null}
            </>
          )}
        </OverflowMenu>
      </span>
    </RowActions>
  );
}
