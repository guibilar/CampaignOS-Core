import { useCallback, useMemo, useState } from "react";
import { useMutation, useQuery } from "urql";
import { Plus, Search, StickyNote } from "lucide-react";
import { Button, FormActions, FormError, Icon, Modal } from "@campaignos/ui";

import {
  DeleteEntityDocument,
  DeleteNoteDocument,
  MeDocument,
  MoveNoteDocument,
  SearchCampaignDocument,
  UpdateEntityDocument,
  UpdateNoteDocument,
} from "../gql/graphql";
import { useAllEntities } from "../hooks/useAllEntities";
import { useAllNotes } from "../hooks/useAllNotes";
import type {
  EntityCategory,
  NotesQuery,
  SearchResultType,
} from "../gql/graphql";
import { useCampaignContext } from "../lib/CampaignContext";
import { useDesktopWindows } from "../lib/DesktopWindowsContext";
import { useLiveRefresh } from "../lib/LiveUpdatesContext";
import { canAuthorNotes, canEditNoteRow } from "../hooks/useCampaignRole";
import {
  buildEntityRoot,
  entityBreadcrumb,
  entityBreadcrumbIcon,
  entityItemsFor,
  parseEntityNodeId,
} from "../lib/entityExplorerSource";
import { CATEGORY_ICON } from "../lib/entityLabels";
import {
  buildNoteRoot,
  isNoteNodeId,
  noteBreadcrumb,
  noteIdFromNodeId,
  noteItemsFor,
  noteMoveTargets,
  noteNodeId,
  NOTES_NODE_ID,
} from "../lib/noteExplorerSource";
import {
  buildSearchRoot,
  isSearchNodeId,
  searchNodeType,
  SEARCH_NODE_ID,
} from "../lib/searchExplorerSource";
import {
  isSearchableTerm,
  nonEmptyGroups,
  searchDataForTerm,
  searchHitHeading,
  searchHitKey,
  searchTypeMeta,
} from "../lib/searchResults";
import { noteDeleteWarning } from "../lib/noteDeleteWarning";
import { defaultNoteVisibility } from "../lib/noteVisibility";
import { formatGraphQLError } from "../lib/graphqlError";
import { useSearchQuery } from "../lib/SearchQueryContext";
import { useExplorerPreferencesContext } from "../lib/ExplorerPreferencesContext";
import { sortExplorerRows } from "../lib/explorerSort";
import { useCoarsePointer } from "../hooks/useCoarsePointer";
import { DEFAULT_VIEW_MODE } from "../hooks/useExplorerPreferences";
import { useDebouncedValue } from "../hooks/useDebouncedValue";
import { useExplorerDrag } from "../hooks/useExplorerDrag";
import { useOpenSearchHit } from "../hooks/useOpenSearchHit";
import { windowQueryGate } from "./WindowQueryGate";
import { useAddEditWindow } from "../hooks/useAddEditWindow";
import { useOpenEntityWindow } from "../hooks/useOpenEntityWindow";
import { useOpenNoteWindow } from "../hooks/useOpenNoteWindow";
import { useQuickCreateWindows } from "../hooks/useQuickCreateWindows";
import { useWindowChromeSync } from "../lib/WindowChromeContext";
import { ExplorerMoveDialog } from "./explorer/ExplorerMoveDialog";
import { ExplorerShell } from "./explorer/ExplorerShell";
import { nodeExists } from "./explorer/explorerTypes";
import type {
  ExplorerCrumb,
  ExplorerItem,
  ExplorerNode,
} from "./explorer/explorerTypes";
import { LazyNoteFormWindow } from "./LazyNoteWindows";
import type { NoteRow } from "./NoteFormWindow";
import type { EntitySummary } from "./EntityWindow";
import styles from "./ExplorerWindow.module.css";

const DEFAULT_NODE_ID = "entities:CHARACTER";

// Roomier than the palette's five: this is the surface you open when the
// fast answer was not enough.
const SEARCH_RESULTS_PER_TYPE = 25;

// Matches the palette's, so the two feel like one search box in two places.
const SEARCH_DEBOUNCE_MS = 250;

// A row of the light Notes document — identity, place and audience only. The
// body and links come from NoteViewWindow's own query when a note is opened.
type TreeNote = NotesQuery["notes"][number];

// One list can hold both kinds at once — a search spans the whole campaign —
// so rows stay tagged until the moment they're turned into ExplorerItems.
type ExplorerRow =
  { kind: "entity"; entity: EntitySummary } | { kind: "note"; note: TreeNote };

/**
 * "Results for “quicksilver” · 13" — narrowed to a type when one is picked,
 * and without a count while the answer for this term is still pending.
 *
 * `truncated` turns the count into "25+ (narrow the search to see the rest)".
 * The server caps hits per type and reports `hasMore`; printing the capped
 * number bare told the reader that a query matching half the campaign had
 * found exactly 25 things.
 */
function searchBreadcrumb(
  query: string,
  filter: SearchResultType | null,
  count: number,
  truncated: boolean,
  pending: boolean,
): ExplorerCrumb[] {
  if (pending) {
    // No count yet: "· 0" beside "Searching…" reads as a finished search
    // that found nothing.
    return [{ id: SEARCH_NODE_ID, label: `Results for \u201c${query}\u201d` }];
  }
  const scope = filter ? ` · ${searchTypeMeta(filter).plural}` : "";
  const total = truncated
    ? `${count}+ · narrow the search to see the rest`
    : `${count}`;
  // One step: results are not a folder you can climb out of, and the way
  // back is the search box itself.
  return [
    {
      id: SEARCH_NODE_ID,
      label: `Results for \u201c${query}\u201d${scope} · ${total}`,
    },
  ];
}

/**
 * The list view's right-hand column for a note: which of the three audiences
 * it is written for. Module scope rather than a closure inside the component,
 * so the memo around the row projection stays one the React Compiler can
 * preserve — a function declared inside a useMemo body is not.
 */
function noteMeta(note: TreeNote, viewerId: string | undefined): string {
  if (note.visibility === "PRIVATE") {
    return "Private";
  }
  if (note.visibility === "TARGETED") {
    const forMe = viewerId ? note.recipientIds.includes(viewerId) : false;
    return forMe ? "For you" : `Handout · ${note.recipientIds.length}`;
  }
  return "";
}

/**
 * Which node the pane should actually be showing.
 *
 * Selection outlives the tree that produced it in four ways, and all four
 * land here rather than in four scattered guards: a search node survives the
 * search being cleared, a browse node survives a search starting, a note node
 * survives the Owner disabling Notes, and — now that the selection is
 * restored from a previous session — any node at all survives the folder it
 * named being deleted or renamed.
 */
function resolveSelection(
  selectedId: string,
  {
    isSearching,
    notesEnabled,
    roots,
    settled,
    browsedId,
    searchTypes,
    noteParents,
  }: {
    isSearching: boolean;
    notesEnabled: boolean;
    roots: ExplorerNode[];
    // False while the tree is still loading: an empty campaign and a campaign
    // that hasn't answered yet look identical to nodeExists, and treating the
    // second as "that folder is gone" would flash Characters on every open.
    settled: boolean;
    // The last folder actually browsed — never a search node. Where clearing
    // the search box lands.
    browsedId: string;
    // The types the current results hold, or null while they are still
    // loading — the search twin of `settled`.
    searchTypes: SearchResultType[] | null;
    // Each note's parent note id, for climbing out of a note folder that has
    // gone — see the end of this function.
    noteParents: ReadonlyMap<string, string | null>;
  },
): string {
  const options = {
    isSearching,
    notesEnabled,
    roots,
    settled,
    browsedId,
    searchTypes,
    noteParents,
  };

  if (isSearching) {
    // Anything that is not a search node means the box was typed into while
    // a folder was selected: show every result, not that folder.
    if (!isSearchNodeId(selectedId)) {
      return SEARCH_NODE_ID;
    }
    // A type picked for an earlier query that this one did not match. Kept,
    // it narrowed the pane to a type with no node and no hits — an empty
    // pane under results that did exist.
    const type = searchNodeType(selectedId);
    return type && searchTypes && !searchTypes.includes(type)
      ? SEARCH_NODE_ID
      : selectedId;
  }

  if (isSearchNodeId(selectedId)) {
    // Narrowing the results to a type and then clearing the box used to land
    // on Characters. The folder that was open before the search is the
    // honest answer, and it's the one this window now remembers anyway.
    // Recursing rather than returning it raw runs it past the two checks
    // below, in case that folder is the one that has since gone away.
    return resolveSelection(browsedId, options);
  }

  if (isNoteNodeId(selectedId) && !notesEnabled) {
    return DEFAULT_NODE_ID;
  }

  if (!settled || nodeExists(roots, selectedId)) {
    return selectedId;
  }

  // A note folder stops being a node the moment its last child is moved or
  // deleted. Landing on Characters for that threw the reader out of the
  // notes they were working in; the nearest folder still standing — usually
  // the one the note itself now sits in as an item — is where they were.
  if (isNoteNodeId(selectedId)) {
    const seen = new Set<string>();
    let noteId = noteIdFromNodeId(selectedId);
    while (noteId && !seen.has(noteId)) {
      seen.add(noteId);
      noteId = noteParents.get(noteId) ?? null;
      if (noteId && nodeExists(roots, noteNodeId(noteId))) {
        return noteNodeId(noteId);
      }
    }
    return nodeExists(roots, NOTES_NODE_ID) ? NOTES_NODE_ID : DEFAULT_NODE_ID;
  }

  return DEFAULT_NODE_ID;
}

export function ExplorerWindow() {
  const { campaignId, role, isWriter, disabledWindows } = useCampaignContext();
  // View mode, sort and the open folder live above this window (see
  // ExplorerPreferencesContext): both shells unmount a window's content the
  // moment it stops being the foreground app, so anything held here would be
  // thrown away every time you looked at something else — which is what made
  // this window reopen on Characters, in medium icons, every single time.
  const { explorer, setViewMode, setSort, setNodeId, setCollapsed } =
    useExplorerPreferencesContext();
  // A phone is not a small desktop here: at 375px the icon grid is two
  // columns of 74px labels, so touch opens in list view and a mouse opens in
  // icons, and each remembers its own pick rather than one overwriting the
  // other.
  const pointer = useCoarsePointer() ? "coarse" : "fine";
  const viewMode = explorer.viewMode[pointer] ?? DEFAULT_VIEW_MODE[pointer];
  // Seeded from the restored folder, then owned locally: a search node
  // selection is a filter on the results, not a folder, so it lives here and
  // is never written back.
  const [selectedId, setSelectedId] = useState(
    () => explorer.nodeId ?? DEFAULT_NODE_ID,
  );
  // Restored the same way the open folder is, and for the same reason: a
  // folded branch used to spring open again the moment you looked at another
  // window. Searching swaps the tree for the result set's own shape, whose
  // nodes have no children to fold, so the browse tree's folds are simply
  // held while that happens.
  const collapsedNodes = useMemo(
    () => new Set(explorer.collapsed ?? []),
    [explorer.collapsed],
  );

  // Shared with the ⌘K palette (CampaignDesktopPage owns the state), so its
  // "See all results" row lands here with the query already typed.
  const { query, setQuery } = useSearchQuery();

  // MeDocument stays: the handout badge below compares against the viewer's
  // user id, which the context deliberately doesn't carry.
  const [{ data: meData }] = useQuery({ query: MeDocument });
  const [{ data, fetching, error }, reexecuteEntities] = useAllEntities({
    campaignId,
  });
  const [
    { data: notesData, fetching: notesFetching, error: notesError },
    reexecuteNotes,
  ] = useAllNotes({ campaignId });

  // Server-side, and across all five content types — the two client-side
  // lists above are the *tree*, and a tree is a poor search index: it holds
  // entities and notes only, it holds whatever fitted in one unpaginated
  // fetch, and it cannot see a note body it did not download. See KAN-280.
  const trimmedQuery = useDebouncedValue(query, SEARCH_DEBOUNCE_MS).trim();
  // What the box reads now, as opposed to what was last sent. Searching is
  // decided by this one, so it starts and ends with the box rather than one
  // debounce later — picking a browse folder clears the query, and the old
  // results lingering over that folder for 250ms read as the click failing.
  // Same rule as the palette's (isSearchableTerm): a term whose only words
  // are one letter becomes the `a:*` prefix query, which matches most of the
  // corpus.
  const liveTerm = query.trim();
  const isSearching = liveTerm !== "" && isSearchableTerm(liveTerm);
  // Results describe the box only once the debounce has caught up with it.
  // Until then the pane is pending, not showing "Results for “old”" under a
  // box that reads something else.
  const resultsCurrent = trimmedQuery === liveTerm;

  // A type picked to narrow one search is a filter on *those* results. Kept
  // across a new term — typed, cleared, or handed over by the palette's "See
  // all results" — it silently narrowed a search nobody had narrowed. So any
  // change to the term puts the selection back on the whole result set
  // (which resolveSelection maps to the browsed folder once searching ends).
  const [previousTerm, setPreviousTerm] = useState(liveTerm);
  if (previousTerm !== liveTerm) {
    setPreviousTerm(liveTerm);
    if (isSearchNodeId(selectedId) && selectedId !== SEARCH_NODE_ID) {
      setSelectedId(SEARCH_NODE_ID);
    }
  }

  // The remembered folder can move without this window doing it: the server
  // workspace hydrating after mount, or another tab picking a folder. Adopt
  // it, but only on a change — this window's own clicks write the same value
  // they select, so they never disagree — and not over an active search,
  // whose end lands on the remembered folder anyway (browsedId below).
  const [previousNodeId, setPreviousNodeId] = useState(explorer.nodeId);
  if (previousNodeId !== explorer.nodeId) {
    setPreviousNodeId(explorer.nodeId);
    if (
      !isSearching &&
      explorer.nodeId &&
      !isSearchNodeId(explorer.nodeId) &&
      explorer.nodeId !== selectedId
    ) {
      setSelectedId(explorer.nodeId);
    }
  }

  const [
    { data: searchResponse, fetching: searchFetching, error: searchError },
    reexecuteSearch,
  ] = useQuery({
    query: SearchCampaignDocument,
    variables: {
      campaignId,
      query: trimmedQuery,
      types: null,
      limit: SEARCH_RESULTS_PER_TYPE,
    },
    // Paused while the debounce trails the box too: the term it would send is
    // one the reader has already typed past (or the empty one they started
    // from).
    pause: !isSearching || !resultsCurrent,
  });
  // Matched against the box, not the debounced term, so a response for the
  // previous term is never presented as the answer to this one.
  const searchData = useMemo(
    () => searchDataForTerm(searchResponse, liveTerm),
    [searchResponse, liveTerm],
  );

  const searchGroups = useMemo(
    () =>
      isSearching
        ? nonEmptyGroups(
            searchData?.searchCampaign.groups ?? [],
            disabledWindows,
          )
        : [],
    [isSearching, searchData, disabledWindows],
  );

  // The four write paths. Renaming and deleting are the two things a folder
  // tree implies you can do, and until now neither was reachable from the
  // window that draws it.
  const [, updateNote] = useMutation(UpdateNoteDocument);
  const [, updateEntity] = useMutation(UpdateEntityDocument);
  const [deleteNoteState, deleteNote] = useMutation(DeleteNoteDocument);
  const { closeWindow } = useDesktopWindows();
  const [deleteEntityState, deleteEntity] = useMutation(DeleteEntityDocument);

  const [, moveNote] = useMutation(MoveNoteDocument);

  const [renamingId, setRenamingId] = useState<string | null>(null);
  // A rename or a drag that the server refused. Neither has a dialog to fail
  // inside, and both used to fail silently: the field closed, the refetch put
  // the old name back, and it looked exactly like nothing had happened.
  const [actionError, setActionError] = useState<string | null>(null);
  const [pendingMove, setPendingMove] = useState<TreeNote | null>(null);
  const [moveError, setMoveError] = useState<string | null>(null);
  const [moving, setMoving] = useState(false);
  const [pendingDelete, setPendingDelete] = useState<ExplorerRow | null>(null);
  const [deleteError, setDeleteError] = useState<string | null>(null);

  const openSearchHit = useOpenSearchHit(campaignId);
  const openEntityWindow = useOpenEntityWindow(campaignId);
  const openNoteWindow = useOpenNoteWindow(campaignId);
  const { openCreateEntityWindow } = useQuickCreateWindows(campaignId, {
    onEntityCreated: () => reexecuteEntities({ requestPolicy: "network-only" }),
  });
  const { openAddEditWindow: openNoteFormWindow } = useAddEditWindow({
    idPrefix: "note-form",
    width: 420,
    height: 520,
  });

  const currentUserId = meData?.me?.id;
  // KAN-90: players author notes too, so the notes branch offers creation to
  // a wider tier than the entity branch does.
  const canCreateNote = canAuthorNotes(role);
  // An Owner who turned the Notes feature off campaign-wide shouldn't meet
  // notes here through the back door.
  const notesEnabled = !disabledWindows.includes("notes");

  const entities: EntitySummary[] = useMemo(() => data?.entities ?? [], [data]);
  const notes: TreeNote[] = useMemo(
    () => (notesEnabled ? (notesData?.notes ?? []) : []),
    [notesData, notesEnabled],
  );
  const noteParents = useMemo(
    () => new Map(notes.map((note) => [note.id, note.parentNoteId ?? null])),
    [notes],
  );

  // Browsing shows the campaign's folders; searching replaces them with the
  // result set's own shape — one root, a child per type that matched, each
  // carrying its count. Selecting a child narrows the pane, which is what
  // filter chips would have done, said in the vocabulary this window already
  // speaks.
  const browseRoots = useMemo(
    () =>
      notesEnabled
        ? [buildEntityRoot(entities), buildNoteRoot(notes)]
        : [buildEntityRoot(entities)],
    [entities, notes, notesEnabled],
  );
  const roots = isSearching ? [buildSearchRoot(searchGroups)] : browseRoots;

  // A selection can outlive the branch it pointed into — the owner disables
  // Notes, or the selected note is deleted elsewhere and its folder is gone.
  // A search node outlives the search that produced it the same way, so
  // clearing the box falls back to the default folder rather than a node the
  // browse tree no longer contains.
  const activeId = resolveSelection(selectedId, {
    isSearching,
    notesEnabled,
    roots: browseRoots,
    settled: !fetching && !notesFetching,
    // Guarded rather than trusted: resolveSelection recurses into this, and
    // a search node here (only reachable by hand-editing storage) would
    // recurse forever.
    browsedId:
      explorer.nodeId && !isSearchNodeId(explorer.nodeId)
        ? explorer.nodeId
        : DEFAULT_NODE_ID,
    searchTypes:
      searchData && !searchFetching
        ? searchGroups.map((group) => group.type)
        : null,
    noteParents,
  });
  const inNotes = isNoteNodeId(activeId);
  const searchFilter = isSearching ? searchNodeType(activeId) : null;

  // Dragging a note onto a folder is the same move "Move to…" makes, through
  // the same mutation, so there is one thing to be right about rather than
  // two that can disagree.
  const noteDrag = useExplorerDrag({
    // A mouse only: on touch a drag competes with scrolling the pane, and the
    // tree it would drop onto is a drawer that is closed. The menu is the
    // path there, which is why it shipped first.
    enabled: inNotes && pointer === "fine",
    canDrop: (itemId, nodeId) => {
      if (!isNoteNodeId(nodeId)) {
        return false;
      }
      const note = notes.find((row) => row.id === itemId);
      if (!note || !canEditNoteRow(note, currentUserId, role)) {
        return false;
      }
      const parentId = noteIdFromNodeId(nodeId);
      if (
        parentId === (note.parentNoteId ?? null) &&
        // A note under a parent the viewer can't see reads as a root but
        // isn't one — dropping it on the root does move it.
        !(parentId === null && note.hasHiddenParent)
      ) {
        // Already filed there; a drop that changes nothing is not a drop.
        return false;
      }
      // Into its own descendant is the cycle the server rejects, and the
      // picker prunes for the same reason.
      return (
        parentId === null ||
        noteMoveTargets(itemId, notes).some((row) => row.id === parentId)
      );
    },
    onDrop: (itemId, nodeId) => {
      setActionError(null);
      void moveNote({
        id: itemId,
        parentNoteId: noteIdFromNodeId(nodeId),
      }).then((result) => {
        // The same rejection "Move to…" renders in its dialog. The drag
        // cannot show it there, but silently snapping the note back is the
        // one answer that teaches nothing.
        if (result.error) {
          setActionError(formatGraphQLError(result.error) ?? "Unable to move.");
          return;
        }
        reexecuteNotes({ requestPolicy: "network-only" });
      });
    },
    onHoverExpand: (nodeId) => {
      if (collapsedNodes.has(nodeId)) {
        setCollapsed([...collapsedNodes].filter((id) => id !== nodeId));
      }
    },
    draggingClassName: styles.dragging,
    dropTargetClassName: styles.dropTarget,
  });

  // Not memoized: at most five groups of twenty-five, filtered and flattened,
  // and `searchFilter` derives from the resolved selection in a way the
  // compiler cannot prove stable — the memo would cost more to justify than
  // the work it saves.
  const shownGroups = searchGroups.filter(
    (group) => !searchFilter || group.type === searchFilter,
  );
  const searchHits = shownGroups.flatMap((group) => group.hits);
  // True when any type still feeding the pane was cut short — narrowing to a
  // type that wasn't capped drops the warning, which is the point of it.
  const searchTruncated = shownGroups.some((group) => group.hasMore);

  /**
   * Renaming commits straight through: the field has already refused an empty
   * or unchanged name, so anything arriving here is a real edit.
   *
   * The id is resolved against the two lists rather than threaded down as a
   * row, because the pane holds ids and only the window knows which kind an id
   * belongs to. A note wins a tie — the two id spaces are separate anyway.
   */
  function renameRow(itemId: string, name: string) {
    setRenamingId(null);
    setActionError(null);
    const isNote = notes.some((note) => note.id === itemId);
    const mutation = isNote
      ? updateNote({ input: { id: itemId, title: name } })
      : updateEntity({ input: { id: itemId, name } });

    void mutation.then((result) => {
      if (result.error) {
        setActionError(formatGraphQLError(result.error) ?? "Unable to rename.");
        return;
      }
      if (isNote) {
        reexecuteNotes({ requestPolicy: "network-only" });
      } else {
        reexecuteEntities({ requestPolicy: "network-only" });
      }
    });
  }

  async function confirmMove(parentNoteId: string | null) {
    if (!pendingMove) {
      return;
    }
    setMoving(true);
    const result = await moveNote({ id: pendingMove.id, parentNoteId });
    setMoving(false);
    if (result.error) {
      // The server rejects cycles and over-deep nesting; the picker prunes
      // the obvious case but the depth cap is only knowable there, so this
      // error is a real one to show rather than a theoretical one.
      setMoveError(formatGraphQLError(result.error) ?? "Unable to move.");
      return;
    }
    setPendingMove(null);
    setMoveError(null);
    reexecuteNotes({ requestPolicy: "network-only" });
  }

  const deleting = deleteNoteState.fetching || deleteEntityState.fetching;

  // Not while it runs, for the reason the move dialog's onCancel gives.
  function cancelDelete() {
    if (!deleting) setPendingDelete(null);
  }

  async function confirmDelete() {
    if (!pendingDelete) {
      return;
    }
    const result =
      pendingDelete.kind === "note"
        ? await deleteNote({ id: pendingDelete.note.id })
        : await deleteEntity({ id: pendingDelete.entity.id });
    if (result.error) {
      // Kept open, showing why: closing on failure would look like it worked.
      setDeleteError(formatGraphQLError(result.error) ?? "Unable to delete.");
      return;
    }
    // A deleted note's own window goes with it, as it does when deleted
    // from that window. Windows on sub-notes stay and re-read: some of a
    // subtree can survive the delete (notes this member may not edit are
    // moved up), and the ping deleteNote sends is what tells them which.
    if (pendingDelete.kind === "note") {
      closeWindow(`note:${pendingDelete.note.id}`);
    }
    setPendingDelete(null);
    setDeleteError(null);
    refetch();
  }

  // Not memoized, for the reason `searchHits` above gives: `activeId` comes
  // out of resolveSelection in a way the compiler cannot prove stable, and a
  // useMemo here is one it cannot preserve — which costs the whole component
  // its automatic memoization to save this. The expensive half is the notes
  // index, and noteExplorerSource caches that per notes array instead, where
  // buildNoteRoot shares it.
  const browseItems: ExplorerItem[] = (() => {
    const folderRows: ExplorerRow[] = inNotes
      ? noteItemsFor(activeId, notes).map((note) => ({
          kind: "note" as const,
          note,
        }))
      : entityItemsFor(activeId, entities).map((entity) => ({
          kind: "entity" as const,
          entity,
        }));

    // Sorted before they become items: an ExplorerItem carries a name and a
    // glyph, not the dates and type the order is built from.
    const sortedRows = sortExplorerRows(folderRows, explorer.sort, (row) =>
      row.kind === "entity"
        ? {
            name: row.entity.name,
            type: row.entity.type,
            createdAt: row.entity.createdAt,
            updatedAt: row.entity.updatedAt,
          }
        : {
            name: row.note.title,
            createdAt: row.note.createdAt,
            updatedAt: row.note.updatedAt,
          },
    );

    return sortedRows.map((row) =>
      row.kind === "entity"
        ? {
            id: row.entity.id,
            name: row.entity.name,
            icon: CATEGORY_ICON[row.entity.category as EntityCategory],
            image: row.entity.image,
            meta: row.entity.type,
            onOpen: () => openEntityWindow(row.entity),
            // No onMove: an entity's folder is its category and type, and
            // changing those drops sheet values the new type's schema does
            // not define — which is why entityTypeChangePreview exists and
            // why that change belongs in the entity form, behind its warning,
            // rather than one menu pick away here.
            ...(isWriter
              ? {
                  onRename: () => setRenamingId(row.entity.id),
                  onDelete: () => {
                    setDeleteError(null);
                    setPendingDelete(row);
                  },
                }
              : {}),
          }
        : {
            id: row.note.id,
            name: row.note.title,
            icon: StickyNote,
            meta: noteMeta(row.note, currentUserId),
            ...(canEditNoteRow(row.note, currentUserId, role)
              ? {
                  onRename: () => setRenamingId(row.note.id),
                  onMove: () => {
                    setMoveError(null);
                    setPendingMove(row.note);
                  },
                  onDelete: () => {
                    setDeleteError(null);
                    setPendingDelete(row);
                  },
                }
              : {}),
            // Carried into the icon views too: which audience a note is for
            // is the thing worth knowing before opening it, and the entity
            // type beside it in `meta` is not.
            badge: noteMeta(row.note, currentUserId),
            onOpen: () => openNoteWindow(row.note.id, row.note.title),
          },
    );
  })();

  // Keyed by type as well as id: the pane can hold an entity and a chat
  // message at once, and only the pair is unique.
  const searchItems: ExplorerItem[] = searchHits.map((hit) => ({
    id: searchHitKey(hit),
    name: searchHitHeading(hit),
    icon: searchTypeMeta(hit.type).icon,
    // A hit only carries an id, so there is no thumbnail to show without a
    // second fetch per row; the type glyph is the honest stand-in.
    meta: searchTypeMeta(hit.type).label,
    snippet: hit.snippet,
    // The same opener the palette uses, so a result cannot lead somewhere
    // different depending on which surface found it.
    onOpen: () => openSearchHit(hit),
  }));

  const items = isSearching ? searchItems : browseItems;

  // useCallback rather than a plain function: useWindowChromeSync lists this
  // in an effect's deps, so a fresh identity per render re-registers the
  // titlebar's refresh control and re-renders the window chrome — and this
  // window re-renders on every keystroke in the search box.
  // The result list is a read path of its own: urql's document cache cannot
  // invalidate it from a note or entity mutation (the response only carries
  // SearchHit/SearchResults typenames), so without an explicit re-run a hit
  // that was hidden or deleted stayed listed, snippet and all, until the
  // query text changed.
  const refetchSearch = useCallback(() => {
    // Not while the debounce still holds the query back: reexecuting ignores
    // `pause` and would search for the term the user has typed past.
    if (isSearching && resultsCurrent) {
      reexecuteSearch({ requestPolicy: "network-only" });
    }
  }, [isSearching, resultsCurrent, reexecuteSearch]);

  const refetch = useCallback(() => {
    reexecuteEntities({ requestPolicy: "network-only" });
    reexecuteNotes({ requestPolicy: "network-only" });
    refetchSearch();
  }, [reexecuteEntities, reexecuteNotes, refetchSearch]);

  // The Explorer is the surface most likely to be open while someone else is
  // filing things into it, so it re-reads on either kind of change — but only
  // the list that changed. Every sheet save, HP tick and tag edit pings
  // ENTITY; re-reading the notes on those too doubled the work for nothing.
  const refetchEntities = useCallback(
    () => reexecuteEntities({ requestPolicy: "network-only" }),
    [reexecuteEntities],
  );
  const refetchNotes = useCallback(
    () => reexecuteNotes({ requestPolicy: "network-only" }),
    [reexecuteNotes],
  );
  useLiveRefresh(["ENTITY"], refetchEntities);
  useLiveRefresh(["NOTE"], refetchNotes);
  // Every searchable kind with a change stream. Chat has none on this channel
  // (it rides its own feed); a retracted message's body is emptied, so it
  // falls out of the next search on its own.
  useLiveRefresh(["ENTITY", "NOTE", "EVENT", "SESSION"], refetchSearch);

  useWindowChromeSync(fetching || notesFetching, refetch);

  function selectNode(nodeId: string) {
    setActionError(null);
    // A search node narrows the results in place; only picking a *browse*
    // folder means "I am done searching, show me that folder" — and only a
    // browse folder is worth remembering for next time.
    if (!isSearchNodeId(nodeId)) {
      setQuery("");
      setNodeId(nodeId);
    }
    setSelectedId(nodeId);
  }

  // A note is both a folder and a document, so the tree row does both jobs:
  // one click browses into it, two opens the note itself.
  function openNode(nodeId: string) {
    if (!isNoteNodeId(nodeId) || nodeId === NOTES_NODE_ID) {
      return;
    }
    const noteId = noteIdFromNodeId(nodeId);
    const note = notes.find((row) => row.id === noteId);
    if (note) {
      openNoteWindow(note.id, note.title);
    }
  }

  function createEntityHere() {
    // Through the source's own parser: an entity type may contain a colon,
    // and only the first two separators are structural.
    openCreateEntityWindow(parseEntityNodeId(activeId));
  }

  // Mirrors NoteViewWindow's sub-note flow, seed and all — a note created
  // from inside a folder belongs to that folder's note.
  function createNoteHere() {
    const parentNoteId = noteIdFromNodeId(activeId) ?? undefined;
    const parent = parentNoteId
      ? notes.find((row) => row.id === parentNoteId)
      : undefined;
    const seed = {
      mode: "create" as const,
      ...(parentNoteId ? { key: `child-${parentNoteId}` } : {}),
      initial: {
        ...(parentNoteId ? { parentNoteId } : {}),
        // Follows the parent, as NoteViewWindow's sub-note does: a SHARED
        // default under a PRIVATE or TARGETED note surfaced the child to
        // every Player as a root. A parent not loaded here is treated as the
        // narrow case rather than guessed wide.
        visibility: defaultNoteVisibility({
          isWriter,
          parentVisibility: parentNoteId
            ? (parent?.visibility ?? "PRIVATE")
            : null,
        }),
      },
    };
    openNoteFormWindow<NoteRow>(
      seed,
      parent ? `New Note under: ${parent.title}` : "New Note",
      (close) => (
        <LazyNoteFormWindow
          campaignId={campaignId}
          mode={seed}
          onSaved={() => reexecuteNotes({ requestPolicy: "network-only" })}
          onClose={close}
        />
      ),
    );
  }

  // Error only: the loading state belongs to ExplorerShell below, which
  // keeps the tree's own chrome around its message rather than replacing the
  // whole window with one line.
  //
  // Entities are the spine of this window — without them there is no tree to
  // put a message inside, so that one failure does replace the window. The
  // other two are branch-shaped and handled below.
  const gate = windowQueryGate({
    fetching: false,
    error,
    loaded: Boolean(data),
    noun: "entities",
  });
  if (gate) {
    return gate;
  }

  // Notes and search each feed the pane on their own, and each used to fail
  // silently into a sentence that said the opposite: a failed searchCampaign
  // rendered "No matches for “x”." and a failed notes query rendered an empty
  // Notes folder, both indistinguishable from a campaign that really is
  // empty. Only the source currently feeding the pane is reported, so a
  // broken notes query doesn't shout while you are browsing entities.
  //
  // Only while that source has nothing to show: a failed refresh keeps the rows
  // it already had, and says so in the notice line instead.
  const paneError = isSearching
    ? resultsCurrent && !searchData
      ? searchError
      : undefined
    : inNotes && !notesData
      ? notesError
      : undefined;
  const refreshFailed = isSearching
    ? resultsCurrent && Boolean(searchError && searchData)
    : inNotes
      ? Boolean(notesError && notesData)
      : Boolean(error);
  const paneErrorMessage = paneError
    ? (formatGraphQLError(paneError) ??
      `Unable to load ${isSearching ? "search results" : "notes"}.`)
    : undefined;

  const headerActions = isSearching ? null : inNotes ? (
    canCreateNote ? (
      <Button
        type="button"
        variant="secondary"
        onClick={createNoteHere}
        aria-label="New note here"
      >
        <Icon icon={Plus} size={14} aria-hidden="true" />
        <span className={styles.newItemLabel}>New note here</span>
      </Button>
    ) : null
  ) : isWriter ? (
    <Button
      type="button"
      variant="secondary"
      onClick={createEntityHere}
      aria-label="New entity here"
    >
      <Icon icon={Plus} size={14} aria-hidden="true" />
      <span className={styles.newItemLabel}>New entity here</span>
    </Button>
  ) : null;

  // The row the delete dialog is about, and what goes with it. A note's
  // editable sub-notes cascade (the rest are moved up a level), and saying so is the whole reason this is a dialog
  // rather than the two-click arm the other list windows use.
  const pendingChildCount =
    pendingDelete?.kind === "note"
      ? notes.filter(
          (row) =>
            row.parentNoteId === pendingDelete.note.id &&
            canEditNoteRow(row, currentUserId, role),
        ).length
      : 0;
  const pendingName =
    pendingDelete?.kind === "note"
      ? pendingDelete.note.title
      : (pendingDelete?.entity.name ?? "");

  return (
    <>
      <ExplorerShell
        roots={roots}
        selectedId={activeId}
        onSelect={selectNode}
        onOpenNode={openNode}
        treeLabel={isSearching ? "Result types" : "Campaign folders"}
        collapsed={collapsedNodes}
        onCollapsedChange={(next) => setCollapsed([...next])}
        breadcrumbIcon={
          isSearching
            ? searchFilter
              ? searchTypeMeta(searchFilter).icon
              : Search
            : inNotes
              ? StickyNote
              : entityBreadcrumbIcon(activeId)
        }
        breadcrumb={
          isSearching
            ? searchBreadcrumb(
                liveTerm,
                searchFilter,
                items.length,
                searchTruncated,
                !searchData,
              )
            : inNotes
              ? noteBreadcrumb(activeId, notes)
              : entityBreadcrumb(activeId)
        }
        headerActions={headerActions}
        items={items}
        // First load only, the CountersWindow/EventWindow/MapsWindow gate: the
        // window chrome already shows an overlay off the same flag, so a second
        // line inside the pane was a redundant signal that also shoved every
        // tile down a row for the length of a refetch.
        fetching={
          isSearching
            ? !searchData && (searchFetching || !resultsCurrent)
            : (fetching && !data) || (notesFetching && !notesData)
        }
        errorMessage={paneErrorMessage}
        notice={
          actionError ??
          (refreshFailed
            ? "Couldn't refresh this list. What you see may be out of date."
            : null)
        }
        loadingMessage={isSearching ? "Searching…" : "Loading campaign…"}
        emptyMessage={
          isSearching
            ? `No matches for “${liveTerm}”.`
            : inNotes
              ? "No notes in this folder."
              : "No entities in this folder."
        }
        viewMode={viewMode}
        onViewModeChange={(mode) => setViewMode(pointer, mode)}
        sort={explorer.sort}
        onSortChange={setSort}
        query={query}
        onQueryChange={(next) => {
          setActionError(null);
          setQuery(next);
        }}
        // Not "entities and notes" any more: this box reaches note bodies,
        // timeline events, session summaries and chat too (KAN-280).
        // Results are a ranked list with excerpts; the icon grids have nowhere
        // to put an excerpt, and a chat hit rendered as a tile is a name and a
        // glyph. The browse view mode comes back when the box is cleared.
        forceListView={isSearching}
        searchLabel="Search this campaign"
        searchPlaceholder="Search entities, notes, timeline, sessions, chat…"
        renamingId={renamingId}
        onRenameSubmit={renameRow}
        onRenameCancel={() => setRenamingId(null)}
        drag={noteDrag}
      />

      {/* Mounted only while confirming, the reason NoteViewWindow gives for
        the same dialog: a closed <dialog> keeps its contents in the
        document, so leaving it mounted would put a second copy of the name
        in the window at all times. */}
      {pendingMove ? (
        <ExplorerMoveDialog
          noteTitle={pendingMove.title}
          currentParentId={pendingMove.parentNoteId ?? null}
          hasHiddenParent={pendingMove.hasHiddenParent ?? false}
          targets={noteMoveTargets(pendingMove.id, notes)}
          error={moveError}
          saving={moving}
          onCancel={() => {
            // The move can't be taken back once sent, and its answer would
            // close whichever dialog was opened next.
            if (!moving) setPendingMove(null);
          }}
          onConfirm={confirmMove}
        />
      ) : null}

      {pendingDelete ? (
        <Modal open onClose={cancelDelete}>
          <h2>Delete {pendingDelete.kind === "note" ? "note" : "entity"}</h2>
          <p>
            Delete <strong>{pendingName}</strong>?
            {pendingDelete.kind === "note"
              ? noteDeleteWarning(pendingChildCount)
              : " Anything linking to it loses the link."}
          </p>
          {deleteError ? <FormError>{deleteError}</FormError> : null}
          <FormActions>
            <Button
              type="button"
              variant="secondary"
              disabled={deleting}
              onClick={cancelDelete}
            >
              Cancel
            </Button>
            <Button
              type="button"
              variant="destructive"
              disabled={deleting}
              onClick={confirmDelete}
            >
              Delete
            </Button>
          </FormActions>
        </Modal>
      ) : null}
    </>
  );
}
