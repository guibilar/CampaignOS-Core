import {
  canEditNote,
  CampaignMemberRepository,
  Entity,
  EntityId,
  EntityRepository,
  Note,
  NOTE_CHANGED_MESSAGE,
  NoteId,
  NoteLink,
  NoteLinkRepository,
  NoteRepository,
  type NoteTreeReader,
  NoteViewer,
  NoteVisibility,
  NotFoundError,
  UserId,
  ValidationError,
} from "@campaignos/domain";

import {
  MAX_TARGETED_RECIPIENTS,
  resolveCampaignRecipients,
} from "../../../shared/campaignRecipients";
import { assertNoNullFields } from "../../../shared/nullableInput";
import {
  hasPinnedLinks,
  parseNoteLinks,
  pinResolvedNameLinks,
  unpinLinks,
} from "./NoteLinkParser";
import type { PinnedLinkTarget } from "./NoteLinkParser";
import { NoteLinkResolver } from "./NoteLinkResolver";
import type { ResolvedNameTarget } from "./NoteLinkResolver";

const MAX_NOTE_DEPTH = 5;

/**
 * How many times a write the service makes on its own behalf — the unpinning
 * a widened note needs — is retried after losing a race to another save. Each
 * retry re-reads the note, and the other save runs the same audience check
 * after its own write, so giving up here never leaves a pin behind.
 */
const MAX_AUDIENCE_REWRITE_ATTEMPTS = 3;
// Notes reconciled per page when a link target narrows; see
// reconcileBacklinkPins.
const BACKLINK_RECONCILE_PAGE_SIZE = 100;
// The most backlinking notes one narrowing rewrites. Each is a read, a
// re-resolve and a conditional write, run after the mutation that narrowed
// the target has already answered — so a target linked from thousands of
// notes is capped rather than left to run unbounded; the rest are re-checked
// on their next save (updateNote re-pins against the audience every time).
const MAX_BACKLINK_RECONCILE_NOTES = 1000;

function isNoteChangedError(error: unknown): boolean {
  return (
    error instanceof ValidationError && error.message === NOTE_CHANGED_MESSAGE
  );
}

export interface CreateNoteDto {
  campaignId: string;
  authorId: string;
  title: string;
  content?: string;
  parentNoteId?: string;
  visibility?: NoteVisibility;
  recipientIds?: string[];
}

export interface UpdateNoteDto {
  id: string;
  title?: string;
  content?: string;
  visibility?: NoteVisibility;
  recipientIds?: string[];
  /** The updatedAt the editor last read; when set, a newer row is refused. */
  expectedUpdatedAt?: string | null;
}

function parseExpectedUpdatedAt(
  value: string | null | undefined,
): Date | undefined {
  if (value == null) {
    return undefined;
  }
  const parsed = new Date(value);
  if (Number.isNaN(parsed.getTime())) {
    throw new ValidationError("expectedUpdatedAt must be a valid date.");
  }
  return parsed;
}

/** Batch size for system-level child walks. */
const CHILD_BATCH_SIZE = 500;

export interface NotePageArgs {
  afterId?: string;
  limit: number;
}

export class NoteService {
  private readonly linkResolver: NoteLinkResolver;

  constructor(
    private readonly repository: NoteRepository,
    private readonly entityRepository: EntityRepository,
    private readonly noteLinkRepository: NoteLinkRepository,
    private readonly campaignMemberRepository: CampaignMemberRepository,
    // Told about notes a reconcile rewrote behind their readers' backs (see
    // reconcileBacklinkPins) — the host publishes a NOTE change for each, so
    // their open windows re-read. A failure in it is logged, never thrown.
    private readonly onNotesRewritten: (
      campaignId: string,
      notes: readonly Note[],
    ) => void = () => {},
  ) {
    this.linkResolver = new NoteLinkResolver(entityRepository, repository);
  }

  async createNote(dto: CreateNoteDto): Promise<Note> {
    const parentNoteId = dto.parentNoteId
      ? (await this.resolveParent(dto.campaignId, dto.parentNoteId)).Id
      : null;

    const recipientIds = await this.resolveRecipients(
      dto.campaignId,
      dto.visibility ?? NoteVisibility.SHARED,
      dto.recipientIds ?? [],
    );

    const note = Note.create({
      campaignId: dto.campaignId,
      authorId: UserId.fromString(dto.authorId),
      title: dto.title,
      content: dto.content,
      parentNoteId,
      visibility: dto.visibility,
      recipientIds,
    });

    const links = await this.resolveAndPinLinks(note);
    if (parentNoteId === null) {
      await this.repository.createWithLinks(note, links);
    } else {
      // The parent was checked above, before the links were resolved; it can
      // have been deleted or moved deeper since. Checked again under the lock
      // that deletes and moves take, so the answer still holds at the insert.
      await this.repository.createWithLinks(note, links, {
        verifyTree: async (tree) => {
          await this.resolveParent(note.CampaignId, parentNoteId.toString(), {
            tree,
          });
        },
      });
    }

    return note;
  }

  async updateNote(dto: UpdateNoteDto): Promise<Note> {
    assertNoNullFields(dto, ["title", "content", "visibility", "recipientIds"]);
    const expectedUpdatedAt = parseExpectedUpdatedAt(dto.expectedUpdatedAt);

    for (let attempt = 1; ; attempt++) {
      const note = await this.repository.findById(NoteId.fromString(dto.id));

      if (!note) {
        throw new NotFoundError("Note not found.");
      }

      if (
        expectedUpdatedAt &&
        note.UpdatedAt.getTime() !== expectedUpdatedAt.getTime()
      ) {
        throw new ValidationError(NOTE_CHANGED_MESSAGE);
      }

      const readStamp = note.UpdatedAt;
      const previousVisibility = note.Visibility;

      if (dto.title !== undefined) {
        note.changeTitle(dto.title);
      }

      const previousContent = note.Content;
      if (dto.content !== undefined) {
        note.changeContent(dto.content);
      }

      if (dto.visibility !== undefined || dto.recipientIds !== undefined) {
        const visibility = dto.visibility ?? note.Visibility;
        // Recipients not sent: keep them when visibility stays the same, drop
        // them when it changes (a note leaving TARGETED loses its handout list).
        const recipientIds =
          dto.recipientIds !== undefined
            ? await this.resolveRecipients(
                note.CampaignId,
                visibility,
                dto.recipientIds,
              )
            : visibility === note.Visibility
              ? note.RecipientIds
              : [];

        note.changeVisibility(visibility, recipientIds);
      }

      const contentChanged = note.Content !== previousContent;
      const visibilityChanged = note.Visibility !== previousVisibility;

      // Links are a function of the content, so only a content change rewrites
      // them. Re-resolving on every save let a title or visibility edit that
      // read the old body replace the link rows a concurrent content save had
      // just written — and re-resolved the links as an author who may have
      // left, silently dropping every link to something only they could see.
      const links = contentChanged ? await this.resolveAndPinLinks(note) : null;

      // A note widened away from PRIVATE keeps its body, and with it every pin
      // made while only the author and the Storyteller tier could read it. Those
      // its new audience may not see are unpinned here; that rewrites content
      // this request did not send, so the write is held to the copy it was
      // computed from rather than overwriting a concurrent content save.
      let rewroteUnsentContent = false;
      if (
        !contentChanged &&
        visibilityChanged &&
        note.Visibility !== NoteVisibility.PRIVATE
      ) {
        const safe = await this.contentSafeForAudience(note);
        if (safe !== note.Content) {
          note.changeContent(safe);
          rewroteUnsentContent = true;
        }
      }

      const wrotePrivatePins =
        contentChanged &&
        note.Visibility === NoteVisibility.PRIVATE &&
        hasPinnedLinks(note.Content);
      const condition =
        expectedUpdatedAt ?? (rewroteUnsentContent ? readStamp : undefined);
      try {
        if (condition) {
          await this.repository.updateWithLinks(note, links, {
            expectedUpdatedAt: condition,
          });
        } else {
          await this.repository.updateWithLinks(note, links);
        }
      } catch (error) {
        if (
          !expectedUpdatedAt &&
          rewroteUnsentContent &&
          attempt < MAX_AUDIENCE_REWRITE_ATTEMPTS &&
          isNoteChangedError(error)
        ) {
          continue;
        }
        throw error;
      }

      // A note leaving SHARED is no longer readable by every member, so a pin
      // to it in another member-read note now tells that note's readers it
      // exists. Same rule resolveAndPinLinks applies at write time.
      if (
        previousVisibility === NoteVisibility.SHARED &&
        note.Visibility !== NoteVisibility.SHARED
      ) {
        // The update has committed; a failure unpinning elsewhere is logged
        // rather than reported as a failed save (the pins are re-checked on
        // each of those notes' next save too), as the entity path does.
        try {
          await this.reconcileBacklinkPins(note.CampaignId, {
            noteId: note.Id.toString(),
          });
        } catch (error) {
          console.error(
            "Couldn't unpin a narrowed note from shared notes.",
            error,
          );
        }
      }

      // The pin decision above was made against the visibility this request
      // read. A content save racing a widening could still land a PRIVATE-only
      // pin in a note that is SHARED by the time both have committed, so
      // whichever of the two writes last re-reads the note and unpins.
      if (visibilityChanged || wrotePrivatePins) {
        return (await this.reconcilePinsWithAudience(note.Id)) ?? note;
      }

      return note;
    }
  }

  /**
   * Deletes the note and every descendant `editor` may edit. Descendants they
   * may not edit — another player's note, a Storyteller-PRIVATE note filed
   * under a player's journal, a handout they are not a recipient of — are not
   * deleted: they are moved up to the deleted note's own parent (or to the
   * root), subtree and all. Cascading into them used to destroy content the
   * caller could never read, because the walk applied no viewer at all.
   *
   * Returns the ids of every note it deleted, so the caller can retire what
   * hangs off them (attachments) once the delete has committed.
   */
  async deleteNote(id: string, editor: NoteViewer): Promise<string[]> {
    // Notes are soft-deleted (deletedAt), so the Postgres ON DELETE CASCADE
    // on parentNoteId never fires. The repository walks and deletes the
    // subtree itself, in one transaction under the note-tree lock: a failure
    // partway through used to leave the parent deleted and some descendants
    // alive, and a concurrent move could slip a note under a deleted parent.
    const deleted = await this.repository.deleteTree(
      NoteId.fromString(id),
      (child) => canEditNote(child, editor.userId, editor.role),
    );

    if (!deleted) {
      throw new NotFoundError("Note not found.");
    }

    return deleted;
  }

  async getNote(id: string): Promise<Note> {
    const note = await this.repository.findById(NoteId.fromString(id));

    if (!note) {
      throw new NotFoundError("Note not found.");
    }

    return note;
  }

  /**
   * One page of the notes `viewer` may see, oldest first. Visibility is
   * applied by the repository *before* the page limit, so a short page
   * (fewer than `limit`) is the end of the list.
   */
  async listVisibleNotes(
    campaignId: string,
    viewer: NoteViewer,
    page: NotePageArgs,
  ): Promise<Note[]> {
    return this.repository.findVisiblePage({ campaignId, viewer, ...page });
  }

  /**
   * One page of `noteId`'s direct children that `viewer` may see. Visibility
   * is applied by the repository before the page limit, so a short page is the
   * end of the list.
   */
  async listVisibleChildren(
    campaignId: string,
    noteId: string,
    viewer: NoteViewer,
    page: NotePageArgs,
  ): Promise<Note[]> {
    return this.repository.findVisiblePage({
      campaignId,
      viewer,
      parentNoteId: noteId,
      ...page,
    });
  }

  /** Every direct child of `noteId`, however many (system-level walks). */
  private async listAllChildren(
    noteId: string,
    tree: NoteTreeReader,
  ): Promise<Note[]> {
    const all: Note[] = [];
    let afterId: string | undefined;

    for (;;) {
      const page = await tree.findChildrenPage(noteId, {
        afterId,
        limit: CHILD_BATCH_SIZE,
      });
      all.push(...page);

      if (page.length < CHILD_BATCH_SIZE) {
        return all;
      }
      afterId = page[page.length - 1].Id.toString();
    }
  }

  async listVisibleRoots(
    campaignId: string,
    viewer: NoteViewer,
    page: NotePageArgs,
  ): Promise<Note[]> {
    return this.repository.findVisiblePage({
      campaignId,
      viewer,
      rootsOnly: true,
      ...page,
    });
  }

  async getParent(note: Note): Promise<Note | null> {
    if (!note.ParentNoteId) {
      return null;
    }

    return this.repository.findById(note.ParentNoteId);
  }

  async moveNote(id: string, parentNoteId: string | null): Promise<Note> {
    const noteId = NoteId.fromString(id);
    const existing = await this.repository.findById(noteId);

    if (!existing) {
      throw new NotFoundError("Note not found.");
    }

    // The cycle and depth checks read the tree, so they run under the
    // campaign's note-tree lock: two opposite moves at once used to both pass
    // and leave the pair each other's parent. Only parentNoteId is written,
    // so a move can no longer revert a concurrent edit of the note's text.
    return this.repository.withMoveLock(
      existing.CampaignId,
      async (setParent, tree) => {
        const note = await tree.findById(noteId);
        if (!note) {
          throw new NotFoundError("Note not found.");
        }

        if (parentNoteId === null) {
          note.moveTo(null);
        } else {
          const parent = await this.resolveParent(
            note.CampaignId,
            parentNoteId,
            {
              tree,
              excludeNoteId: note.Id,
              carriedHeight: await this.subtreeHeight(note, tree),
            },
          );
          note.moveTo(parent.Id);
        }

        await setParent(note.Id, note.ParentNoteId);
        return note;
      },
    );
  }

  /** The outgoing links of many notes in one read, keyed by note id. */
  listLinksForNotes(noteIds: string[]): Promise<Map<string, NoteLink[]>> {
    return this.noteLinkRepository.findByNotes(noteIds);
  }

  /** Live notes by id in one read, keyed by id. */
  async findNotes(ids: string[]): Promise<Map<string, Note>> {
    const notes = await this.repository.findByIds(
      ids.map((id) => NoteId.fromString(id)),
    );

    return new Map(notes.map((note) => [note.Id.toString(), note]));
  }

  /**
   * The first page of each note's backlinks, as `listNoteBacklinks` would
   * return it for that note alone, for many notes in one read.
   */
  listNoteBacklinksForNotes(
    campaignId: string,
    noteIds: string[],
    viewer: NoteViewer,
    limit: number,
  ): Promise<Map<string, Note[]>> {
    return this.repository.findVisibleBacklinksForNotes({
      campaignId,
      viewer,
      noteIds,
      limit,
    });
  }

  async listLinkedEntities(noteId: string): Promise<Entity[]> {
    const links = await this.noteLinkRepository.findByNote(noteId);
    const entityIds = links
      .map((link) => link.TargetEntityId)
      .filter((id): id is string => id !== null);

    return this.hydrateEntities(entityIds);
  }

  async listLinkedNotes(noteId: string): Promise<Note[]> {
    const links = await this.noteLinkRepository.findByNote(noteId);
    const noteIds = links
      .map((link) => link.TargetNoteId)
      .filter((id): id is string => id !== null);

    return this.hydrateNotes(noteIds);
  }

  /**
   * One page of the notes `viewer` may see that link to the note `noteId`.
   * Visibility is applied before the page limit (the capped link read this
   * replaces filtered afterwards, so past 500 backlinks the newest vanished and
   * a Player's list shrank by every note they could not see).
   */
  async listNoteBacklinks(
    campaignId: string,
    noteId: string,
    viewer: NoteViewer,
    page: NotePageArgs,
  ): Promise<Note[]> {
    return this.repository.findVisiblePage({
      campaignId,
      viewer,
      linksToNoteId: noteId,
      ...page,
    });
  }

  /** As `listNoteBacklinks`, for the notes that link to an entity. */
  async listEntityBacklinks(
    campaignId: string,
    entityId: string,
    viewer: NoteViewer,
    page: NotePageArgs,
  ): Promise<Note[]> {
    return this.repository.findVisiblePage({
      campaignId,
      viewer,
      linksToEntityId: entityId,
      ...page,
    });
  }

  /**
   * Handout recipients must belong to the note's campaign — a targeted note
   * addressed to a stranger would silently never be visible to them.
   */
  private async resolveRecipients(
    campaignId: string,
    visibility: NoteVisibility,
    recipientIds: string[],
  ): Promise<UserId[]> {
    // Refused before any lookup: the domain would refuse it anyway, and
    // resolving first let a list nobody could use cost a query per id.
    if (visibility !== NoteVisibility.TARGETED && recipientIds.length > 0) {
      throw new ValidationError("Only targeted notes can have recipients.");
    }

    return resolveCampaignRecipients(
      this.campaignMemberRepository,
      campaignId,
      recipientIds,
      {
        max: MAX_TARGETED_RECIPIENTS,
        tooManyMessage: `A targeted note cannot have more than ${MAX_TARGETED_RECIPIENTS} recipients.`,
        notMemberMessage:
          "All note recipients must be members of the campaign.",
      },
    );
  }

  /**
   * Parses [[links]] out of the note's content and resolves them against
   * existing entities/notes. createNote/updateNote persist the result together
   * with the note itself in one transaction, so a failure here can't leave the
   * note saved with stale or missing links.
   *
   * Also pins every name-only label that resolved to its target's id (see
   * pinResolvedNameLinks), rewriting the note's content in place, so the
   * rendered body keeps pointing where the stored link row points after the
   * target is renamed. A link to the note itself is dropped: a note is not its
   * own backlink.
   */
  private async resolveAndPinLinks(note: Note): Promise<NoteLink[]> {
    const parsedLinks = parseNoteLinks(note.Content);
    if (parsedLinks.length === 0) {
      // A pin the parser skips (a blank label) still carries an id.
      if (
        note.Visibility !== NoteVisibility.PRIVATE &&
        hasPinnedLinks(note.Content)
      ) {
        note.changeContent(this.unpinForAudience(note, note.Content, []));
      }
      return [];
    }
    const { targets, nameTargets, explicitTargets } =
      await this.linkResolver.resolveDetailed(
        note.CampaignId,
        parsedLinks,
        await this.authorView(note),
      );

    const noteId = note.Id.toString();
    const isSelf = (target: { targetNoteId?: string }) =>
      target.targetNoteId === noteId;

    // Pinning writes the target's id into the stored body, which reaches
    // every reader of this note. A PRIVATE note's readers are its author
    // (who resolved the link) and the Storyteller tier (who see everything),
    // so anything may be pinned there; in any other note only a target all
    // members can read is, or the id would tell readers a hidden record by
    // that name exists. The link row is kept either way — reads filter it
    // per viewer — the label just stays as written.
    const anyReaderMaySeeTarget = (target: { readableByAll: boolean }) =>
      note.Visibility === NoteVisibility.PRIVATE || target.readableByAll;
    const pinnedNames = pinResolvedNameLinks(note.Content, (label) => {
      const target = nameTargets.get(label);
      if (!target || isSelf(target) || !anyReaderMaySeeTarget(target)) {
        return null;
      }
      return target.targetEntityId
        ? { kind: "entity", id: target.targetEntityId }
        : { kind: "note", id: target.targetNoteId! };
    });
    // The same rule holds for a pin the author wrote out (the link picker
    // inserts one) or one carried over from when the note was PRIVATE: in a
    // note other members read, a pin stays only on a target they can all see.
    // Pins made just above are all such targets.
    const readable = [...explicitTargets.values(), ...nameTargets.values()];
    const forAudience = (content: string) =>
      note.Visibility === NoteVisibility.PRIVATE
        ? content
        : this.unpinForAudience(note, content, readable);
    const pinned = forAudience(pinnedNames);
    if (pinned !== note.Content) {
      try {
        note.changeContent(pinned);
      } catch (error) {
        // Pinning lengthens the text; a note already at the length cap keeps
        // its labels as written rather than failing the save — but still
        // loses the pins its audience may not see, which only shortens it.
        if (!(error instanceof ValidationError)) {
          throw error;
        }
        const unpinnedOnly = forAudience(note.Content);
        if (unpinnedOnly !== note.Content) {
          note.changeContent(unpinnedOnly);
        }
      }
    }

    return targets
      .filter((target) => !isSelf(target))
      .map((target) => NoteLink.create({ noteId, ...target }));
  }

  /**
   * Unpins `target` from every member-read note that links to it, once the
   * target is no longer readable by every member — an entity narrowed from
   * PUBLIC, or a note that left SHARED. A pin is only ever written into such a
   * note while its target is readable by all (see resolveAndPinLinks), so
   * without this a later narrowing left the id in a body players still read,
   * telling them a record by that name exists and still pointing at it.
   *
   * Each note goes through reconcilePinsWithAudience, which re-resolves its
   * pins as its author and rewrites only what its audience may not see — so a
   * pin to a target that is (again) readable by all stays. Returns the ids of
   * the notes it rewrote.
   */
  async reconcileBacklinkPins(
    campaignId: string,
    target: { entityId: string } | { noteId: string },
  ): Promise<string[]> {
    const rewritten: Note[] = [];
    let visited = 0;
    let afterId: string | undefined;
    try {
      for (;;) {
        const ids = await this.repository.findAudienceBacklinkIds({
          campaignId,
          target,
          afterId,
          limit: BACKLINK_RECONCILE_PAGE_SIZE,
        });
        for (const id of ids) {
          if ("noteId" in target && id === target.noteId) {
            continue;
          }
          if (visited >= MAX_BACKLINK_RECONCILE_NOTES) {
            console.warn(
              `Stopped unpinning a narrowed link target after ${MAX_BACKLINK_RECONCILE_NOTES} notes; the rest are re-checked on their next save.`,
              { campaignId, target },
            );
            return rewritten.map((note) => note.Id.toString());
          }
          visited += 1;
          const rewrote = await this.reconcilePinsWithAudience(
            NoteId.fromString(id),
          );
          if (rewrote) {
            rewritten.push(rewrote);
          }
        }
        if (ids.length < BACKLINK_RECONCILE_PAGE_SIZE) {
          return rewritten.map((note) => note.Id.toString());
        }
        afterId = ids[ids.length - 1];
      }
    } finally {
      // Even a reconcile that failed partway rewrote what it rewrote.
      if (rewritten.length > 0) {
        try {
          this.onNotesRewritten(campaignId, rewritten);
        } catch (error) {
          console.error("Couldn't announce unpinned notes.", error);
        }
      }
    }
  }

  /**
   * Re-reads the note and, if it is no longer PRIVATE, unpins whatever its
   * audience may not see (see updateNote). The write is conditional on the
   * copy it read, and retried a bounded number of times: the save that beat
   * it runs this same check after its own write. Returns the note it rewrote,
   * or null when nothing needed rewriting.
   */
  private async reconcilePinsWithAudience(id: NoteId): Promise<Note | null> {
    for (let attempt = 1; attempt <= MAX_AUDIENCE_REWRITE_ATTEMPTS; attempt++) {
      const current = await this.repository.findById(id);
      if (!current || current.Visibility === NoteVisibility.PRIVATE) {
        return null;
      }

      const readStamp = current.UpdatedAt;
      const safe = await this.contentSafeForAudience(current);
      if (safe === current.Content) {
        return null;
      }

      current.changeContent(safe);
      try {
        await this.repository.updateWithLinks(current, null, {
          expectedUpdatedAt: readStamp,
        });
        return current;
      } catch (error) {
        if (error instanceof NotFoundError) {
          return null;
        }
        if (!isNoteChangedError(error)) {
          throw error;
        }
      }
    }

    return null;
  }

  /**
   * The note's content with every pin its audience may not see unpinned.
   * Links rows are untouched: they are by id and filtered per reader, and the
   * targets themselves have not changed — only who reads the body has.
   */
  private async contentSafeForAudience(note: Note): Promise<string> {
    if (
      note.Visibility === NoteVisibility.PRIVATE ||
      !hasPinnedLinks(note.Content)
    ) {
      return note.Content;
    }

    const pins = parseNoteLinks(note.Content).filter(
      (link) => link.explicitTargetType,
    );
    const { explicitTargets } =
      pins.length === 0
        ? { explicitTargets: new Map<string, ResolvedNameTarget>() }
        : await this.linkResolver.resolveDetailed(
            note.CampaignId,
            pins,
            await this.authorView(note),
          );

    return this.unpinForAudience(note, note.Content, [
      ...explicitTargets.values(),
    ]);
  }

  /**
   * Unpins every `[[Label|kind:<id>]]` in `content` except those naming the
   * note itself or one of `readable` that every member can read. TARGETED is
   * held to the same bar as SHARED: its recipients are players, and a target
   * readable by every member is the one a player is sure to be able to read.
   */
  private unpinForAudience(
    note: Note,
    content: string,
    readable: ResolvedNameTarget[],
  ): string {
    const keep = new Set<string>([`note:${note.Id.toString()}`]);
    for (const target of readable) {
      if (target.readableByAll) {
        keep.add(
          target.targetEntityId
            ? `entity:${target.targetEntityId}`
            : `note:${target.targetNoteId}`,
        );
      }
    }

    return unpinLinks(content, ({ kind, id }: PinnedLinkTarget) =>
      keep.has(`${kind}:${id}`),
    );
  }

  /**
   * Whose eyes links are resolved through: the author's (see
   * LinkResolutionViewer). An author who has since left falls back to the
   * narrowest view.
   */
  private async authorView(note: Note) {
    const membership =
      await this.campaignMemberRepository.findByCampaignAndUser(
        note.CampaignId,
        note.AuthorId,
      );
    return {
      userId: note.AuthorId,
      role: membership?.Role ?? ("OBSERVER" as const),
    };
  }

  /**
   * Validates a candidate parent: must exist, must be in the same campaign,
   * must not create a cycle (excludeNoteId appearing among its ancestors),
   * and must not push the moved/created note past MAX_NOTE_DEPTH levels.
   */
  /**
   * How many levels of descendants sit below `note` — 0 for a leaf. A move
   * carries the whole subtree along, so the depth cap has to count it: only
   * checking the new parent's ancestors let a chain be hung under a deep note
   * and land its leaves well past MAX_NOTE_DEPTH. Stops once the cap is
   * already exceeded, which also bounds the walk.
   */
  private async subtreeHeight(
    note: Note,
    tree: NoteTreeReader,
  ): Promise<number> {
    let level = [note];
    let height = 0;

    while (height < MAX_NOTE_DEPTH) {
      // One at a time: the reads share the lock transaction's connection.
      const children: Note[] = [];
      for (const current of level) {
        children.push(
          ...(await this.listAllChildren(current.Id.toString(), tree)),
        );
      }

      if (children.length === 0) {
        break;
      }

      height++;
      level = children;
    }

    return height;
  }

  private async resolveParent(
    campaignId: string,
    parentNoteId: string,
    options: {
      /** Where to read from: the tree lock's own transaction, when under it. */
      tree?: NoteTreeReader;
      excludeNoteId?: NoteId;
      /** Levels of descendants travelling with the note (see subtreeHeight). */
      carriedHeight?: number;
    } = {},
  ): Promise<Note> {
    const {
      tree = this.repository,
      excludeNoteId,
      carriedHeight = 0,
    } = options;
    const parent = await tree.findById(NoteId.fromString(parentNoteId));

    if (!parent) {
      throw new NotFoundError("Parent note not found.");
    }

    if (parent.CampaignId !== campaignId) {
      throw new ValidationError("Parent note must be in the same campaign.");
    }

    let ancestor: Note | null = parent;
    let depth = 1;

    while (ancestor) {
      if (excludeNoteId && ancestor.Id.equals(excludeNoteId)) {
        throw new ValidationError("Moving this note would create a cycle.");
      }

      if (depth >= MAX_NOTE_DEPTH) {
        throw new ValidationError(
          `Notes cannot be nested more than ${MAX_NOTE_DEPTH} levels deep.`,
        );
      }

      if (!ancestor.ParentNoteId) {
        break;
      }

      ancestor = await tree.findById(ancestor.ParentNoteId);
      depth++;
    }

    // After the walk rather than inside it, so a move into the note's own
    // subtree is reported as the cycle it is, not as a depth overflow.
    if (depth + carriedHeight >= MAX_NOTE_DEPTH) {
      throw new ValidationError(
        `Notes cannot be nested more than ${MAX_NOTE_DEPTH} levels deep.`,
      );
    }

    return parent;
  }

  /**
   * One query, not one per id.
   *
   * These two were `Promise.all(ids.map(findById))`, i.e. a database round
   * trip per link. MAX_NOTE_LINKS is 200, so a single note could cost 201
   * queries and `{ notes { linkedNotes { id } } }` over a large campaign ran
   * to ~100k — a document the depth, cost and execution-budget caps all
   * accept, because they count resolver invocations rather than round trips.
   *
   * Re-indexed against the requested order so callers still see links in the
   * order the note declared them; ids that no longer resolve (deleted, or
   * never existed) drop out exactly as they did before.
   */
  private async hydrateEntities(entityIds: string[]): Promise<Entity[]> {
    const entities = await this.entityRepository.findByIds(
      entityIds.map((id) => EntityId.fromString(id)),
    );
    const byId = new Map(
      entities.map((entity) => [entity.Id.toString(), entity]),
    );

    return entityIds
      .map((id) => byId.get(id))
      .filter((entity): entity is Entity => entity !== undefined);
  }

  private async hydrateNotes(noteIds: string[]): Promise<Note[]> {
    const notes = await this.repository.findByIds(
      noteIds.map((id) => NoteId.fromString(id)),
    );
    const byId = new Map(notes.map((note) => [note.Id.toString(), note]));

    return noteIds
      .map((id) => byId.get(id))
      .filter((note): note is Note => note !== undefined);
  }
}
