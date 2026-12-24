import { StickyNote } from "lucide-react";

import type {
  ExplorerCrumb,
  ExplorerNode,
} from "../components/explorer/explorerTypes";

export const NOTES_NODE_ID = "notes";

// The only fields the tree needs. Kept structural rather than importing
// NoteRow so this module stays a pure data shaper with no reach into the
// note form's own view model.
export interface ExplorerNoteRow {
  id: string;
  title: string;
  parentNoteId?: string | null;
}

export function isNoteNodeId(nodeId: string): boolean {
  return nodeId === NOTES_NODE_ID || nodeId.startsWith(`${NOTES_NODE_ID}:`);
}

export function noteNodeId(noteId: string): string {
  return `${NOTES_NODE_ID}:${noteId}`;
}

// Exported for the same reason parseEntityNodeId is: ExplorerWindow opens and
// seeds notes from a node id, and the source owns the id format.
export function noteIdFromNodeId(nodeId: string): string | null {
  if (nodeId === NOTES_NODE_ID) {
    return null;
  }
  return nodeId.slice(NOTES_NODE_ID.length + 1);
}

// The `notes` query is visibility-filtered server-side, so a child whose
// parent the viewer can't read arrives with a parentNoteId pointing at
// nothing. Such a note is treated as a root rather than dropped — a Player
// holding one handout filed under a Storyteller's private note should still
// see their handout.
function effectiveParentId(
  note: ExplorerNoteRow,
  known: Set<string>,
): string | null {
  return note.parentNoteId && known.has(note.parentNoteId)
    ? note.parentNoteId
    : null;
}

/**
 * One index per notes array, reused across renders.
 *
 * `buildNoteRoot`, `noteItemsFor` and `noteBreadcrumb` each want the same
 * parent index, and Explorer calls all three on every render — including
 * every keystroke in the search box, since the query lives above the window.
 * A WeakMap keyed on the array urql hands back is the cheapest way to build
 * it once: a new array means new data, and the old entry goes away with it.
 */
const indexCache = new WeakMap<object, Map<string | null, unknown[]>>();

function indexByParent<T extends ExplorerNoteRow>(
  notes: T[],
): Map<string | null, T[]> {
  const cached = indexCache.get(notes);
  if (cached) {
    return cached as Map<string | null, T[]>;
  }
  const built = buildIndexByParent(notes);
  indexCache.set(notes, built as Map<string | null, unknown[]>);
  return built;
}

function buildIndexByParent<T extends ExplorerNoteRow>(
  notes: T[],
): Map<string | null, T[]> {
  const known = new Set(notes.map((note) => note.id));
  const byParent = new Map<string | null, T[]>();
  for (const note of notes) {
    const parentId = effectiveParentId(note, known);
    const siblings = byParent.get(parentId) ?? [];
    siblings.push(note);
    byParent.set(parentId, siblings);
  }
  // The notes query carries no ordering field, so siblings are sorted by
  // title for the same reason groupByType sorts its type folders: the tree
  // shouldn't reshuffle as notes are added or renamed.
  for (const siblings of byParent.values()) {
    siblings.sort((a, b) => a.title.localeCompare(b.title));
  }
  return byParent;
}

// Explorer's notes branch: a "Notes" root over the campaign's real
// parentNoteId hierarchy. A note becomes a folder only if it has children —
// childless notes appear solely as items in their parent's content pane, the
// same split entities use (types are folders, entities are items). Without
// that rule a 40-note campaign would render a 40-row tree.
export function buildNoteRoot<T extends ExplorerNoteRow>(
  notes: T[],
): ExplorerNode {
  const byParent = indexByParent(notes);
  // NoteService rejects cycles on write, but a self-parented row would spin
  // this recursion forever, and the tree is the last thing standing between
  // bad data and a hung window.
  const visited = new Set<string>();

  function childrenOf(parentId: string | null): ExplorerNode[] {
    const nodes: ExplorerNode[] = [];
    for (const note of byParent.get(parentId) ?? []) {
      if (visited.has(note.id)) {
        continue;
      }
      visited.add(note.id);
      // A note is a folder when it has children of any kind — the count is
      // every child, while the nested nodes are only the children that are
      // folders themselves. Deriving "is a folder" from the nested nodes
      // instead would collapse the whole tree: leaves are never folders, so
      // their parents would look childless, and so on up to the root.
      const childNotes = byParent.get(note.id) ?? [];
      if (childNotes.length === 0) {
        continue;
      }
      nodes.push({
        id: noteNodeId(note.id),
        label: note.title,
        count: childNotes.length,
        children: childrenOf(note.id),
      });
    }
    return nodes;
  }

  const children = childrenOf(null);
  return {
    id: NOTES_NODE_ID,
    label: "Notes",
    icon: StickyNote,
    count: (byParent.get(null) ?? []).length,
    children,
  };
}

/**
 * The same hierarchy as `buildNoteRoot`, but with every note a folder.
 *
 * The browse tree deliberately shows a childless note only as an item — a
 * 40-note campaign would otherwise render a 40-row tree. A move picker wants
 * the opposite: every note is somewhere you can file another one, whether or
 * not anything is filed there yet, and a destination you cannot pick is not a
 * destination.
 */
export function buildNoteMoveRoot<T extends ExplorerNoteRow>(
  notes: T[],
): ExplorerNode {
  const byParent = indexByParent(notes);
  const visited = new Set<string>();

  function childrenOf(parentId: string | null): ExplorerNode[] {
    const nodes: ExplorerNode[] = [];
    for (const note of byParent.get(parentId) ?? []) {
      if (visited.has(note.id)) {
        continue;
      }
      visited.add(note.id);
      const children = childrenOf(note.id);
      nodes.push({
        id: noteNodeId(note.id),
        label: note.title,
        count: (byParent.get(note.id) ?? []).length,
        children,
      });
    }
    return nodes;
  }

  return {
    id: NOTES_NODE_ID,
    label: "Notes",
    icon: StickyNote,
    count: (byParent.get(null) ?? []).length,
    children: childrenOf(null),
  };
}

/**
 * The notes a given note may legally be moved under.
 *
 * Everything except the note itself and everything filed below it — moving a
 * note into its own descendant is the cycle the server rejects, and offering
 * it in a picker only to have the mutation fail is a worse way to say no.
 *
 * A courtesy, not the guard: the server checks cycles and the depth cap
 * regardless, and this cannot see notes the viewer may not read.
 */
export function noteMoveTargets<T extends ExplorerNoteRow>(
  noteId: string,
  notes: T[],
): T[] {
  const byParent = indexByParent(notes);
  const excluded = new Set<string>([noteId]);

  // Breadth-first rather than recursive: the same self-parent and cycle data
  // buildNoteRoot guards against would otherwise hang this too.
  const queue = [noteId];
  while (queue.length > 0) {
    const parentId = queue.shift() as string;
    for (const child of byParent.get(parentId) ?? []) {
      if (excluded.has(child.id)) {
        continue;
      }
      excluded.add(child.id);
      queue.push(child.id);
    }
  }

  return notes.filter((note) => !excluded.has(note.id));
}

export function noteItemsFor<T extends ExplorerNoteRow>(
  nodeId: string,
  notes: T[],
): T[] {
  if (!isNoteNodeId(nodeId)) {
    return [];
  }
  return indexByParent(notes).get(noteIdFromNodeId(nodeId)) ?? [];
}

/**
 * The path from the Notes root down to `nodeId`, one segment per folder.
 *
 * Segments rather than one joined string so the shell can make everything but
 * the last one clickable: a four-deep note chain had no way back up short of
 * finding the parent in the tree, which on touch is a drawer that is closed.
 */
export function noteBreadcrumb(
  nodeId: string,
  notes: ExplorerNoteRow[],
): ExplorerCrumb[] {
  const root: ExplorerCrumb = { id: NOTES_NODE_ID, label: "Notes" };
  const noteId = noteIdFromNodeId(nodeId);
  if (!noteId) {
    return [root];
  }
  const known = new Set(notes.map((note) => note.id));
  const byId = new Map(notes.map((note) => [note.id, note]));
  const path: ExplorerCrumb[] = [];
  const seen = new Set<string>();
  let current = byId.get(noteId);
  while (current && !seen.has(current.id)) {
    seen.add(current.id);
    path.unshift({ id: noteNodeId(current.id), label: current.title });
    const parentId = effectiveParentId(current, known);
    current = parentId ? byId.get(parentId) : undefined;
  }
  return [root, ...path];
}
