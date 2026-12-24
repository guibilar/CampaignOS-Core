import type { ExplorerNode } from "./explorerTypes";

/**
 * The keyboard model for the folder tree, kept out of the component.
 *
 * A tree's arrow keys are not a list's: ArrowDown walks the *visible* rows in
 * render order regardless of depth, while ArrowLeft and ArrowRight fold and
 * unfold, and ArrowLeft on an already-folded row jumps to its parent. That is
 * four rules over a recursive structure, which is exactly the shape that is
 * miserable to verify through a mounted component and trivial to verify here.
 */

export interface VisibleTreeRow {
  node: ExplorerNode;
  /** 0 for a root. Feeds both the indent and `aria-level` (which is 1-based). */
  depth: number;
  /** The row that owns this one, for the ArrowLeft-jumps-to-parent rule. */
  parentId: string | null;
  hasChildren: boolean;
  expanded: boolean;
}

/**
 * The rows a reader can actually see, flattened in render order.
 *
 * This is the list the roving tab index moves through, so it has to agree with
 * what the tree renders down to the ordering — a collapsed branch contributes
 * its own row and none of its descendants'.
 */
export function visibleRows(
  roots: ExplorerNode[],
  collapsed: ReadonlySet<string>,
): VisibleTreeRow[] {
  const rows: VisibleTreeRow[] = [];

  function walk(nodes: ExplorerNode[], depth: number, parentId: string | null) {
    for (const node of nodes) {
      const hasChildren = node.children.length > 0;
      const expanded = hasChildren && !collapsed.has(node.id);
      rows.push({ node, depth, parentId, hasChildren, expanded });
      if (expanded) {
        walk(node.children, depth + 1, node.id);
      }
    }
  }

  walk(roots, 0, null);
  return rows;
}

/** What a key press means, resolved against the row it happened on. */
export type TreeKeyAction =
  | { type: "expand" }
  | { type: "collapse" }
  | { type: "focus"; nodeId: string }
  | { type: "open" }
  | { type: "none" };

/**
 * ArrowLeft/ArrowRight only. Up, down, Home and End are `useRovingTabIndex`'s
 * job — it already owns them for every other composite widget in the app, and
 * a second implementation here would be one more place for the two to drift.
 *
 * Enter is deliberately *not* handled: the row is a button, and a button
 * already fires its onClick for Enter and Space. Adding a handler for it is
 * what made an earlier version of this window open the same thing twice.
 */
export function treeKeyAction(
  key: string,
  row: VisibleTreeRow | undefined,
): TreeKeyAction {
  if (!row) {
    return { type: "none" };
  }

  if (key === "ArrowRight") {
    // Unfold, then step into what unfolding revealed — the second press being
    // "go to the first child" is what makes a tree navigable with one hand.
    if (row.hasChildren && !row.expanded) {
      return { type: "expand" };
    }
    if (row.expanded) {
      return { type: "focus", nodeId: row.node.children[0].id };
    }
    return { type: "none" };
  }

  if (key === "ArrowLeft") {
    if (row.expanded) {
      return { type: "collapse" };
    }
    // Already folded, or a leaf: climb. A root has nowhere to climb to and
    // stays put rather than wrapping to somewhere surprising.
    return row.parentId
      ? { type: "focus", nodeId: row.parentId }
      : { type: "none" };
  }

  return { type: "none" };
}
