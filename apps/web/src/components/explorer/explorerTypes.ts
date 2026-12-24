import type { ReactNode } from "react";
import type { LucideIcon } from "lucide-react";

// The whole contract between ExplorerShell and whatever it is browsing.
// The shell knows nothing about entities or notes: a "source" module in
// src/lib turns its own domain rows into these two shapes, and every
// difference between the two kinds (what icon to draw, what to show in the
// list view's right column, what happens on open) is carried by the data
// rather than branched on inside the shell.

// How the content pane draws what a folder holds: one row per item, or an
// icon grid at one of three densities. Lives here rather than in
// ExplorerShell because the pick is persisted (see useExplorerPreferences),
// so modules outside the component tree have to name the type too.
export type ExplorerViewMode = "list" | "small" | "medium" | "large";

export interface ExplorerNode {
  // Unique across the whole tree, and parseable by the source that produced
  // it — "entities:CHARACTER:NPC", "notes:<noteId>". Selection is a plain
  // string so the shell never has to understand the hierarchy it renders.
  id: string;
  label: string;
  // Roots and entity categories draw one; type and sub-note folders don't,
  // the same way the tree looked before it went generic.
  icon?: LucideIcon;
  count: number;
  /**
   * Whether `count` is a floor rather than a total — rendered as "25+".
   *
   * Only search nodes set it: `searchCampaign` caps its hits per type and
   * reports `hasMore`, and a tree that prints the capped number as if it were
   * the answer is a tree that lies about how much it found.
   */
  truncated?: boolean;
  children: ExplorerNode[];
}

/**
 * One step of the path shown above the content pane.
 *
 * The sources hand back the whole path rather than a joined string, so the
 * shell can make every step but the last a way back to that folder. `id` is
 * the same node id the tree uses, so following one is an ordinary selection.
 */
export interface ExplorerCrumb {
  id: string;
  label: string;
}

export interface ExplorerItem {
  id: string;
  name: string;
  // Fallback glyph when there's no thumbnail — notes always fall back.
  icon: LucideIcon;
  image?: string | null;
  // The list view's right-hand column: an entity's type, a note's
  // visibility badge.
  meta?: ReactNode;
  /**
   * The one piece of metadata that has to survive into the icon views.
   *
   * Separate from `meta` because most of it does not: an entity's type under
   * all sixty tiles is noise, while a note's visibility is the thing worth
   * knowing before you open it — and three of the four view modes used to
   * drop it, the desktop default among them. The shell still branches on
   * nothing; the source decides what is worth a badge.
   */
  badge?: ReactNode;
  // A matched excerpt, shown under the name in list view only — the icon
  // grids have no second line to put it on. Segments rather than a string
  // because the matched runs are highlighted, and rendering server-sent
  // markup over campaign prose is the one thing this must not do.
  snippet?: { text: string; matched: boolean }[];
  onOpen: () => void;
  /**
   * The write actions, when this viewer is allowed them.
   *
   * Optional one by one rather than a single `canEdit` flag: an entity can be
   * renamed and deleted but not moved (its folder is its category and type,
   * and changing those drops sheet fields the new type does not define — see
   * entityTypeChangePreview), while a note can do all three. An absent handler
   * is how the window says "not this row, not this viewer", so the shell never
   * has to know about roles or kinds.
   */
  onRename?: () => void;
  onMove?: () => void;
  onDelete?: () => void;
}

/**
 * Whether a node id still names a folder in the current tree.
 *
 * A selection can outlive the tree that produced it — a restored one most of
 * all, since it was saved in a previous session: the note it pointed at may
 * be deleted, its entity type renamed, or the whole Notes branch turned off
 * by the Owner. The window falls back to its default folder when this is
 * false, rather than showing an empty pane for a folder nobody can reach.
 */
export function nodeExists(roots: ExplorerNode[], nodeId: string): boolean {
  return roots.some(
    (node) => node.id === nodeId || nodeExists(node.children, nodeId),
  );
}
