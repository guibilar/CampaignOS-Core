import { useId, useMemo } from "react";
import type { CSSProperties, KeyboardEvent, MouseEvent } from "react";
import { ChevronRight } from "lucide-react";
import { Icon } from "@campaignos/ui";

import { useRovingTabIndex } from "../../hooks/useRovingTabIndex";
import { treeKeyAction, visibleRows } from "./explorerTreeNav";
import type { ExplorerNode } from "./explorerTypes";
import styles from "../ExplorerWindow.module.css";

// Deeper than this and a 180px tree (120px on mobile) has no room left for
// the label, so the indent stops growing while the tree keeps nesting.
const MAX_INDENT_DEPTH = 4;

export interface ExplorerTreeProps {
  roots: ExplorerNode[];
  selectedId: string;
  onSelect: (nodeId: string) => void;
  // Opening a folder that is also a thing you can open — a note is both.
  // Entity folders don't pass this. Reached by Enter as well as by double
  // click: the double click alone made this mouse-only, and unreachable on
  // touch, where the drawer closes on the first tap so a second never lands.
  onOpen?: (nodeId: string) => void;
  label: string;
  /**
   * The folded branches, and the setter for them.
   *
   * Controlled rather than owned here for the reason view mode and the open
   * folder are: both shells unmount a window's content the moment it stops
   * being the foreground app, so a fold held here was undone by looking at
   * anything else. This component argued the opposite, and was right until
   * that unmounting started.
   */
  collapsed: ReadonlySet<string>;
  onCollapsedChange: (collapsed: Set<string>) => void;
}

/**
 * The folder tree, rendered to arbitrary depth as a real `tree` widget.
 *
 * The rows are the `li`s themselves rather than buttons inside them, which is
 * not a stylistic choice: a `treeitem` may not contain a focusable element of
 * its own, and the previous shape — two buttons per row, one for the label and
 * one for the chevron — made the tree 32 tab stops on a seeded campaign and
 * put 40 presses between the search box and the first item in the pane. One
 * tab stop now, with the arrows moving inside it (`useRovingTabIndex`, the
 * same hook the taskbar and the desktop icons use) and left/right folding.
 *
 * Collapse state lives here — nothing above needs to know which branches are
 * folded — but the *flattened* view of it is shared with the roving tab index,
 * so `visibleRows` has to agree with what is rendered down to the ordering.
 */
export function ExplorerTree({
  roots,
  selectedId,
  onSelect,
  onOpen,
  label,
  collapsed,
  onCollapsedChange,
}: ExplorerTreeProps) {
  const treeId = useId();

  const rows = useMemo(() => visibleRows(roots, collapsed), [roots, collapsed]);
  const roving = useRovingTabIndex({
    ids: rows.map((row) => row.node.id),
    orientation: "vertical",
  });

  // Collapsing only hides the subfolders — it deliberately leaves the
  // selection alone, so folding a branch away doesn't yank the content pane
  // out from under you, same as Explorer's own tree.
  function setBranchCollapsed(nodeId: string, next: boolean) {
    if (collapsed.has(nodeId) === next) {
      return;
    }
    const updated = new Set(collapsed);
    if (next) {
      updated.add(nodeId);
    } else {
      updated.delete(nodeId);
    }
    onCollapsedChange(updated);
  }

  function focusRow(container: HTMLElement, nodeId: string) {
    container
      .querySelector<HTMLElement>(`[data-roving-id="${CSS.escape(nodeId)}"]`)
      ?.focus();
  }

  function handleKeyDown(event: KeyboardEvent<HTMLElement>) {
    const focusedId = (event.target as HTMLElement).dataset.rovingId;

    if (event.key === "Enter" || event.key === " ") {
      // A `li` is not a button, so activation is this component's job now.
      // Enter opens where a row can be opened (a note is a folder and a
      // document at once); Space selects, the split every tree uses.
      event.preventDefault();
      if (focusedId) {
        onSelect(focusedId);
        if (event.key === "Enter") {
          onOpen?.(focusedId);
        }
      }
      return;
    }

    const action = treeKeyAction(
      event.key,
      rows.find((row) => row.node.id === focusedId),
    );

    if (action.type === "none") {
      // Up, down, Home and End are the roving hook's — one implementation of
      // them for every composite widget in the app.
      roving.handleKeyDown(event);
      return;
    }

    event.preventDefault();
    if (action.type === "expand" && focusedId) {
      setBranchCollapsed(focusedId, false);
    } else if (action.type === "collapse" && focusedId) {
      setBranchCollapsed(focusedId, true);
    } else if (action.type === "focus") {
      focusRow(event.currentTarget, action.nodeId);
    }
  }

  // A treeitem contains its own subtree, so a click on a nested row bubbles
  // through every ancestor row on its way up. Without this guard, picking a
  // type folder selected its category instead — the last handler to run wins,
  // and that is the outermost one.
  function isOwnRow(event: MouseEvent<HTMLElement>): boolean {
    return (
      (event.target as HTMLElement).closest('[role="treeitem"]') ===
      event.currentTarget
    );
  }

  // The chevron is a plain span rather than the button it used to be — a
  // treeitem cannot hold one — so the fold is hit-tested out of the row's own
  // click rather than caught by a nested handler.
  function handleRowClick(event: MouseEvent<HTMLElement>, nodeId: string) {
    if (!isOwnRow(event)) {
      return;
    }
    if ((event.target as HTMLElement).closest("[data-disclosure]")) {
      setBranchCollapsed(nodeId, !collapsed.has(nodeId));
      return;
    }
    onSelect(nodeId);
  }

  // The root list and the nested ones are rendered by two callers rather than
  // one with a computed role: a dynamic `role` is invisible to the a11y lint
  // rules, which then read the element as the plain <ul> it is written as.
  function renderNodes(nodes: ExplorerNode[], depth: number) {
    return (
      <ul className={styles.nodeList} role="group">
        {renderRows(nodes, depth)}
      </ul>
    );
  }

  function renderRows(nodes: ExplorerNode[], depth: number) {
    return (
      <>
        {nodes.map((node) => {
          const isCollapsed = collapsed.has(node.id);
          const hasChildren = node.children.length > 0;
          const isCurrent = selectedId === node.id;
          // A treeitem's accessible name is computed from its contents, and
          // its contents include the nested group — so left alone, "Entities"
          // announces itself as its whole subtree. Pointing the name at the
          // row keeps it to the label and its count, which is what the row
          // said back when it was a button.
          const rowId = `${treeId}-${node.id}`;
          const itemProps = roving.itemProps(node.id);
          return (
            // eslint-disable-next-line jsx-a11y/click-events-have-key-events -- the keyboard model belongs to the tree, not the row: one handler on the [role=tree] above owns arrows, Home/End, Enter and Space for every row, which is what a roving tabindex is. A per-row listener would need its own container lookup to move focus to a sibling.
            <li
              key={node.id}
              role="treeitem"
              className={depth === 0 ? styles.rootGroup : undefined}
              aria-level={depth + 1}
              aria-labelledby={rowId}
              aria-selected={isCurrent}
              aria-expanded={hasChildren ? !isCollapsed : undefined}
              {...itemProps}
              onFocus={(event) => {
                // focusin bubbles and treeitems nest, so focusing a type
                // folder also fired its category's handler — and the
                // outermost one won, leaving the roving tab index pointing at
                // an ancestor of the row the reader is actually on. Every
                // arrow press then moved relative to the wrong place.
                if (event.target === event.currentTarget) {
                  itemProps.onFocus();
                }
              }}
              onClick={(event) => handleRowClick(event, node.id)}
              onDoubleClick={(event) => {
                if (isOwnRow(event)) {
                  onOpen?.(node.id);
                }
              }}
            >
              <div
                id={rowId}
                className={styles.folderRow}
                data-current={isCurrent || undefined}
                style={
                  {
                    "--explorer-depth": Math.min(depth, MAX_INDENT_DEPTH),
                  } as CSSProperties
                }
              >
                {hasChildren ? (
                  <span
                    className={styles.disclosure}
                    data-disclosure
                    aria-hidden="true"
                  >
                    <Icon
                      icon={ChevronRight}
                      size={12}
                      className={
                        isCollapsed
                          ? styles.chevron
                          : `${styles.chevron} ${styles.chevronOpen}`
                      }
                    />
                  </span>
                ) : (
                  <span
                    className={styles.disclosureSpacer}
                    aria-hidden="true"
                  />
                )}
                <span className={styles.folder}>
                  {node.icon ? (
                    <Icon icon={node.icon} size={15} aria-hidden="true" />
                  ) : null}
                  <span className={styles.folderLabel}>{node.label}</span>
                  <span
                    className={styles.count}
                    // "25+" rather than "25": the count is a floor when the
                    // source says the list was cut short.
                    title={
                      node.truncated
                        ? `At least ${node.count} — narrow the search to see the rest`
                        : undefined
                    }
                  >
                    {node.count}
                    {node.truncated ? "+" : ""}
                  </span>
                </span>
              </div>
              {hasChildren && !isCollapsed
                ? renderNodes(node.children, depth + 1)
                : null}
            </li>
          );
        })}
      </>
    );
  }

  return (
    <nav className={styles.tree} aria-label={label}>
      <ul
        className={styles.nodeList}
        role="tree"
        aria-label={label}
        onKeyDown={handleKeyDown}
      >
        {renderRows(roots, 0)}
      </ul>
    </nav>
  );
}
