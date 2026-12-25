import { Note } from "./Note";
import { NoteId } from "./NoteId";
import { NoteLink } from "../noteLink";
import type { CampaignRole } from "../campaignMember";
import type { UserId } from "../user";

/** Who is reading; decides which notes a page may contain. */
export interface NoteViewer {
  userId: UserId;
  role: CampaignRole;
}

export interface FindVisibleNotesPageQuery {
  campaignId: string;
  viewer: NoteViewer;
  /** Only notes with no parent. */
  rootsOnly?: boolean;
  /** Only direct children of this note. */
  parentNoteId?: string;
  /** Only notes holding an outgoing link to this note (its backlinks). */
  linksToNoteId?: string;
  /** Only notes holding an outgoing link to this entity (its backlinks). */
  linksToEntityId?: string;
  /**
   * Keyset cursor for the last note of the previous page: its
   * `NotePageCursor` (`<createdAt ISO>|<id>`, read with no lookup, so a row
   * hidden or deleted since the previous page does not break the next), or —
   * from a client that predates it — its bare id, looked up through the
   * viewer's visibility. The page starts strictly after it in (createdAt, id)
   * order.
   */
  afterId?: string;
  /** Page size; the caller enforces the DoS bound. */
  limit: number;
}

/** The reads a check of the note tree needs. */
export type NoteTreeReader = Pick<
  NoteRepository,
  "findById" | "findChildrenPage"
>;

export interface NoteRepository {
  findById(id: NoteId): Promise<Note | null>;

  /**
   * One query for many ids, in place of N `findById` calls.
   *
   * `NoteService` hydrated a note's links with `Promise.all(ids.map(findById))`,
   * which is one database round trip per link. With MAX_NOTE_LINKS at 200,
   * a single accepted document over 500 notes issued ~100k queries — priced
   * at well under the query-cost cap, because the cost model counts resolver
   * invocations rather than round trips.
   *
   * Missing ids are simply absent from the result; order is not guaranteed,
   * so callers that care should re-index by id.
   */
  findByIds(ids: NoteId[]): Promise<Note[]>;

  /**
   * One page of the notes `viewer` may see (the same rule as `canViewNote`),
   * oldest first, in a stable (createdAt, id) order.
   *
   * Visibility is applied inside the query, before the page limit. This used
   * to be a `findByCampaign` capped at 500 rows with the visibility filter
   * applied to the survivors, so in a campaign with more than 500 notes the
   * newest vanished for everybody and a Player's list shrank by every
   * Storyteller-only note among the 500 oldest. A page shorter than `limit`
   * is therefore the end of the list; there is no silent total cap.
   */
  findVisiblePage(query: FindVisibleNotesPageQuery): Promise<Note[]>;

  /**
   * The first page of each note's backlinks, for many notes in one read,
   * keyed by target note id: for every id, exactly what
   * `findVisiblePage({ campaignId, viewer, linksToNoteId: id, limit })` would
   * return. First pages only — a cursor is per note, so a paged read goes
   * through findVisiblePage.
   */
  findVisibleBacklinksForNotes(query: {
    campaignId: string;
    viewer: NoteViewer;
    noteIds: string[];
    limit: number;
  }): Promise<Map<string, Note[]>>;

  /**
   * Ids of the live notes in a campaign that other members read (anything but
   * PRIVATE) holding an outgoing link to the given entity or note, oldest
   * first by id, one keyset page at a time. Unfiltered by viewer on purpose:
   * it serves the pin reconciliation run when that target narrows, which has
   * to reach every such note — a handout addressed to others included.
   */
  findAudienceBacklinkIds(query: {
    campaignId: string;
    target: { entityId: string } | { noteId: string };
    afterId?: string;
    limit: number;
  }): Promise<string[]>;

  findByTitle(campaignId: string, title: string): Promise<Note[]>;

  /**
   * One keyset page of a note's direct children, oldest first, for
   * system-level walks that need *every* child regardless of who is asking
   * (cascade delete, subtree height). Not viewer-filtered: user-facing child
   * lists go through `findVisiblePage({ parentNoteId })`.
   *
   * Replaces `findChildren`, which stopped at 500 - so deleting a note with
   * more than 500 children left the rest alive under a deleted parent. Callers
   * loop until a page shorter than `limit`.
   */
  findChildrenPage(
    parentNoteId: string,
    page: { afterId?: string; limit: number },
  ): Promise<Note[]>;

  create(note: Note): Promise<void>;

  /**
   * Writes the note's editable content: title, content, visibility and
   * recipients. Never `parentNoteId` (that is `withMoveLock`'s job, so a
   * content save cannot revert a concurrent move) and never `deletedAt` (that
   * is `softDelete`'s, so a save that read the row just before a delete cannot
   * bring it back). Conditional on the note still being live: throws
   * NotFoundError when it was deleted in between.
   */
  update(note: Note): Promise<void>;

  /**
   * Soft-deletes the note if it is still live. Returns false when it was
   * already deleted (a concurrent delete got there first).
   */
  softDelete(note: Note): Promise<boolean>;

  /**
   * Soft-deletes `rootId` and every live descendant `shouldDelete` accepts,
   * with their note links, in one transaction under the campaign's note-tree
   * lock — so a failure partway through cannot leave half a subtree alive,
   * and a concurrent move cannot slip a note under a parent being deleted.
   * A descendant `shouldDelete` rejects is kept, subtree and all, and moved
   * up to the root's own parent. Returns the ids deleted (root first), or
   * null when the root was already gone.
   */
  deleteTree(
    rootId: NoteId,
    shouldDelete: (note: Note) => boolean,
  ): Promise<string[] | null>;

  /**
   * Runs `run` while holding the campaign's note-tree lock, so two moves
   * cannot both pass their cycle/depth checks against a tree the other is
   * about to change (X under Y and Y under X at once would leave each the
   * other's parent and both unreachable from every root). `setParent` writes
   * only `parentNoteId`, inside the locked transaction. `run` must read the
   * tree through `tree`, which uses that transaction too: a read through the
   * repository needs a second connection while the first is held, and enough
   * moves at once then wait on each other for one. Throws NotFoundError from
   * `setParent` when the note is gone.
   */
  withMoveLock<T>(
    campaignId: string,
    run: (
      setParent: (noteId: NoteId, parentNoteId: NoteId | null) => Promise<void>,
      tree: NoteTreeReader,
    ) => Promise<T>,
  ): Promise<T>;

  /**
   * Persists the note and replaces its outgoing links in one transaction,
   * so a failure partway through can't leave the note saved with stale or
   * missing links.
   *
   * `verifyTree` runs first, holding the campaign's note-tree lock (see
   * withMoveLock): a note filed under a parent passes it to check that the
   * parent is still there and still shallow enough. A throw creates nothing.
   */
  createWithLinks(
    note: Note,
    links: NoteLink[],
    options?: { verifyTree?: (tree: NoteTreeReader) => Promise<void> },
  ): Promise<void>;

  /**
   * As `update`, plus replacing the note's outgoing links — or leaving them
   * untouched when `links` is null (the content did not change, so neither
   * did what it links to).
   *
   * With `expectedUpdatedAt`, the write only applies while the stored row
   * still carries that timestamp; a row changed meanwhile is refused with a
   * ValidationError rather than overwritten.
   */
  updateWithLinks(
    note: Note,
    links: NoteLink[] | null,
    options?: { expectedUpdatedAt?: Date },
  ): Promise<void>;
}

/** Refusal for a save made against a copy of the note that is no longer current. */
export const NOTE_CHANGED_MESSAGE =
  "This note changed since you opened it. Reopen it to see the latest version, then make your edit again.";
