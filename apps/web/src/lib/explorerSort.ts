import {
  ArrowDownAZ,
  ArrowUpAZ,
  Clock,
  FolderTree,
  Pencil,
} from "lucide-react";
import type { LucideIcon } from "lucide-react";

// How the Explorer's content pane orders what a folder holds. The folder
// *tree* keeps its own fixed ordering (categories in their declared order,
// sibling notes by title) — a tree that reshuffles as you sort is a tree you
// can't learn the shape of, so this is a content-pane concern only.

export type ExplorerSort =
  | "name-asc"
  | "name-desc"
  | "type"
  | "created-desc"
  | "created-asc"
  | "updated-desc";

export const DEFAULT_EXPLORER_SORT: ExplorerSort = "name-asc";

export interface ExplorerSortOption {
  value: ExplorerSort;
  label: string;
  icon: LucideIcon;
}

export const EXPLORER_SORTS: ExplorerSortOption[] = [
  { value: "name-asc", label: "Name (A–Z)", icon: ArrowDownAZ },
  { value: "name-desc", label: "Name (Z–A)", icon: ArrowUpAZ },
  // Entities carry a type; notes don't, so in the notes branch this option
  // degrades to the name order rather than doing nothing visible.
  { value: "type", label: "Type", icon: FolderTree },
  { value: "created-desc", label: "Newest first", icon: Clock },
  { value: "created-asc", label: "Oldest first", icon: Clock },
  { value: "updated-desc", label: "Recently updated", icon: Pencil },
];

export function isExplorerSort(value: unknown): value is ExplorerSort {
  return EXPLORER_SORTS.some((option) => option.value === value);
}

// The only fields the comparators read. Callers project their own rows into
// this shape rather than this module knowing what an entity or a note is —
// the same split the *ExplorerSource modules use.
export interface ExplorerSortable {
  name: string;
  type?: string | null;
  createdAt?: string | null;
  updatedAt?: string | null;
}

function compareNames(a: ExplorerSortable, b: ExplorerSortable): number {
  return a.name.localeCompare(b.name);
}

// A row with no timestamp (an entity summary built somewhere that doesn't
// carry them, a note the API answered without one) sorts to the end of a
// date order rather than to whichever end `undefined` happens to fall on.
function compareTimes(
  a: string | null | undefined,
  b: string | null | undefined,
  direction: "asc" | "desc",
): number {
  const timeA = a ? Date.parse(a) : Number.NaN;
  const timeB = b ? Date.parse(b) : Number.NaN;
  const hasA = Number.isFinite(timeA);
  const hasB = Number.isFinite(timeB);

  if (!hasA && !hasB) {
    return 0;
  }
  if (!hasA) {
    return 1;
  }
  if (!hasB) {
    return -1;
  }
  return direction === "asc" ? timeA - timeB : timeB - timeA;
}

function comparator(
  sort: ExplorerSort,
): (a: ExplorerSortable, b: ExplorerSortable) => number {
  switch (sort) {
    case "name-desc":
      return (a, b) => compareNames(b, a);
    case "type":
      return (a, b) =>
        (a.type ?? "").localeCompare(b.type ?? "") || compareNames(a, b);
    case "created-desc":
      return (a, b) =>
        compareTimes(a.createdAt, b.createdAt, "desc") || compareNames(a, b);
    case "created-asc":
      return (a, b) =>
        compareTimes(a.createdAt, b.createdAt, "asc") || compareNames(a, b);
    case "updated-desc":
      return (a, b) =>
        compareTimes(a.updatedAt, b.updatedAt, "desc") || compareNames(a, b);
    case "name-asc":
    default:
      return compareNames;
  }
}

/**
 * Orders a folder's rows, without mutating the array it was handed.
 *
 * `keyOf` projects each row into the four fields above, so a list holding
 * entities and notes at once sorts by one rule rather than by two branches.
 */
export function sortExplorerRows<T>(
  rows: T[],
  sort: ExplorerSort,
  keyOf: (row: T) => ExplorerSortable,
): T[] {
  const compare = comparator(sort);
  return [...rows].sort((a, b) => compare(keyOf(a), keyOf(b)));
}
