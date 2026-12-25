import {
  FindVisibleNotesPageQuery,
  isStorytellerTier,
  Note,
  NOTE_CHANGED_MESSAGE,
  NoteId,
  NoteLink,
  NotePageCursor,
  NoteRepository,
  type NoteTreeReader,
  type NoteViewer,
  NotFoundError,
  ValidationError,
} from "@campaignos/domain";
import type { Prisma } from "@campaignos/database";

import { prisma } from "@campaignos/database";
import { NoteMapper } from "./NoteMapper";
import { NoteLinkMapper } from "../../noteLinks/infrastructure/NoteLinkMapper";
import { MAX_LIST_RESULTS } from "@campaignos/database";
import { lockCampaignMembers } from "../../campaignMembers/infrastructure/lockCampaignMembers";

const NOTE_RECIPIENTS_GONE_MESSAGE =
  "All note recipients must be members of the campaign.";

function recipientIdsOf(note: Note): string[] {
  return note.RecipientIds.map((id) => id.toString());
}

/**
 * Mirrors canViewNote in the domain: author, SHARED, PRIVATE for the
 * Storyteller tier, TARGETED for a named recipient (a Storyteller gets no
 * special access to someone else's handout). A TARGETED note with no
 * recipients left reads as PRIVATE, exactly as canViewNoteRecord and
 * Note.rehydrate read it — without that, such a row's children would list
 * as roots for a Storyteller who can open the parent itself.
 */
function visibleTo(viewer: NoteViewer): Prisma.NoteWhereInput[] {
  const viewerId = viewer.userId.toString();
  const visible: Prisma.NoteWhereInput[] = [
    { authorId: viewerId },
    { visibility: "SHARED" },
    {
      visibility: "TARGETED",
      recipients: { some: { userId: viewerId } },
    },
  ];
  if (isStorytellerTier(viewer.role)) {
    visible.push(
      { visibility: "PRIVATE" },
      { visibility: "TARGETED", recipients: { none: {} } },
    );
  }
  return visible;
}

type Db = Pick<Prisma.TransactionClient, "note">;

async function findById(db: Db, id: NoteId): Promise<Note | null> {
  const record = await db.note.findFirst({
    where: {
      id: id.toString(),
      deletedAt: null,
    },
    include: { recipients: true },
  });

  if (!record) {
    return null;
  }

  return NoteMapper.toDomain(record);
}

async function findChildrenPage(
  db: Db,
  parentNoteId: string,
  page: { afterId?: string; limit: number },
): Promise<Note[]> {
  let after: Prisma.NoteWhereInput = {};
  const position =
    page.afterId !== undefined ? NotePageCursor.tryDecode(page.afterId) : null;
  if (position) {
    after = {
      OR: [
        { createdAt: { gt: position.createdAt } },
        { createdAt: position.createdAt, id: { gt: position.id } },
      ],
    };
  } else if (page.afterId !== undefined) {
    // Internal walk (NoteService), no viewer to apply. A soft-deleted
    // row still marks a valid position.
    const cursor = await db.note.findFirst({
      where: { id: page.afterId, parentNoteId },
      select: { createdAt: true },
    });
    if (!cursor) {
      throw new ValidationError("Invalid pagination cursor");
    }
    after = {
      OR: [
        { createdAt: { gt: cursor.createdAt } },
        { createdAt: cursor.createdAt, id: { gt: page.afterId } },
      ],
    };
  }

  const records = await db.note.findMany({
    where: { parentNoteId, deletedAt: null, ...after },
    include: { recipients: true },
    // id breaks createdAt ties so the keyset cursor never skips or repeats.
    orderBy: [{ createdAt: "asc" }, { id: "asc" }],
    take: page.limit,
  });

  return records.map(NoteMapper.toDomain);
}

/** The tree reads on one transaction, for a check made under its lock. */
function treeReader(db: Db): NoteTreeReader {
  return {
    findById: (id) => findById(db, id),
    findChildrenPage: (parentNoteId, page) =>
      findChildrenPage(db, parentNoteId, page),
  };
}

async function lockNoteTree(
  tx: Prisma.TransactionClient,
  campaignId: string,
): Promise<void> {
  await tx.$executeRaw`
    SELECT pg_advisory_xact_lock(hashtext(${`note-tree:${campaignId}`}))
  `;
}

export class PrismaNoteRepository implements NoteRepository {
  async findById(id: NoteId): Promise<Note | null> {
    return findById(prisma, id);
  }

  async findByIds(ids: NoteId[]): Promise<Note[]> {
    if (ids.length === 0) {
      return [];
    }

    // Same soft-delete and include shape as findById, so a batched hydrate
    // and a single one cannot disagree about what a note looks like.
    const records = await prisma.note.findMany({
      where: {
        id: { in: ids.map((id) => id.toString()) },
        deletedAt: null,
      },
      include: { recipients: true },
      orderBy: { createdAt: "asc" },
      take: MAX_LIST_RESULTS,
    });

    return records.map(NoteMapper.toDomain);
  }

  async findAudienceBacklinkIds(query: {
    campaignId: string;
    target: { entityId: string } | { noteId: string };
    afterId?: string;
    limit: number;
  }): Promise<string[]> {
    const { campaignId, target, afterId, limit } = query;
    const rows = await prisma.note.findMany({
      where: {
        campaignId,
        deletedAt: null,
        visibility: { not: "PRIVATE" },
        linksOut: {
          some:
            "entityId" in target
              ? { targetEntityId: target.entityId }
              : { targetNoteId: target.noteId },
        },
        ...(afterId !== undefined ? { id: { gt: afterId } } : {}),
      },
      select: { id: true },
      orderBy: { id: "asc" },
      take: limit,
    });
    return rows.map((row) => row.id);
  }

  async findVisiblePage(query: FindVisibleNotesPageQuery): Promise<Note[]> {
    const {
      campaignId,
      viewer,
      rootsOnly,
      parentNoteId,
      linksToNoteId,
      linksToEntityId,
      afterId,
      limit,
    } = query;
    const visible = visibleTo(viewer);

    const and: Prisma.NoteWhereInput[] = [{ OR: visible }];

    if (rootsOnly) {
      // A root as the viewer sees it: Note.parentNoteId reads null when the
      // parent is deleted or hidden from this viewer, so such a note has to
      // be listed here too. Filtering on parentNoteId IS NULL alone left a
      // Player's own note under a Storyteller-PRIVATE parent reachable from
      // no root and no parent's children.
      and.push({
        OR: [
          { parentNoteId: null },
          { parent: { is: { deletedAt: { not: null } } } },
          { parent: { is: { NOT: { OR: visible } } } },
        ],
      });
    }
    if (parentNoteId !== undefined) {
      and.push({ parentNoteId });
    }
    if (linksToNoteId !== undefined) {
      and.push({ linksOut: { some: { targetNoteId: linksToNoteId } } });
    }
    if (linksToEntityId !== undefined) {
      and.push({ linksOut: { some: { targetEntityId: linksToEntityId } } });
    }

    const position =
      afterId !== undefined ? NotePageCursor.tryDecode(afterId) : null;

    if (position) {
      // The cursor names its own position: no row is read, so a hidden,
      // deleted or never-existing note at that position is all the same to
      // the query, and a note hidden since the previous page doesn't break
      // the next one.
      and.push({
        OR: [
          { createdAt: { gt: position.createdAt } },
          { createdAt: position.createdAt, id: { gt: position.id } },
        ],
      });
    } else if (afterId !== undefined) {
      // Legacy bare-id cursor. Looked up through the same visibility as the
      // page, and without the deletedAt filter. A row the viewer cannot see is reported exactly like
      // a missing one, so a cursor is not a probe for whether a hidden row
      // exists. A soft-deleted row still marks a valid position, so a list
      // refreshed after a delete (or deleted under someone mid-paging) carries
      // on instead of failing.
      const cursor = await prisma.note.findFirst({
        where: { id: afterId, campaignId, OR: visible },
        select: { createdAt: true },
      });
      if (!cursor) {
        throw new ValidationError("Invalid pagination cursor");
      }
      and.push({
        OR: [
          { createdAt: { gt: cursor.createdAt } },
          { createdAt: cursor.createdAt, id: { gt: afterId } },
        ],
      });
    }

    const records = await prisma.note.findMany({
      where: {
        campaignId,
        deletedAt: null,
        AND: and,
      },
      include: { recipients: true },
      // id breaks createdAt ties so the keyset cursor never skips or repeats.
      orderBy: [{ createdAt: "asc" }, { id: "asc" }],
      take: limit,
    });

    return records.map(NoteMapper.toDomain);
  }

  async findVisibleBacklinksForNotes(query: {
    campaignId: string;
    viewer: NoteViewer;
    noteIds: string[];
    limit: number;
  }): Promise<Map<string, Note[]>> {
    const { campaignId, viewer, noteIds, limit } = query;
    const byTarget = new Map<string, Note[]>();

    if (noteIds.length === 0) {
      return byTarget;
    }

    // Every visible note linking to any of the targets, in the same
    // (createdAt, id) order findVisiblePage pages in. Each target's list is
    // then that order filtered to its own linkers and cut at `limit` — the
    // rows findVisiblePage({ linksToNoteId }) would return for its first page.
    // Bounded by the campaign's visible notes, since each linker appears once.
    const records = await prisma.note.findMany({
      where: {
        campaignId,
        deletedAt: null,
        AND: [
          { OR: visibleTo(viewer) },
          { linksOut: { some: { targetNoteId: { in: noteIds } } } },
        ],
      },
      include: {
        recipients: true,
        linksOut: {
          where: { targetNoteId: { in: noteIds } },
          select: { targetNoteId: true },
        },
      },
      orderBy: [{ createdAt: "asc" }, { id: "asc" }],
    });

    for (const record of records) {
      const note = NoteMapper.toDomain(record);
      const targets = new Set(
        record.linksOut
          .map((link) => link.targetNoteId)
          .filter((id): id is string => id !== null),
      );

      for (const target of targets) {
        const notes = byTarget.get(target) ?? [];

        if (notes.length < limit) {
          notes.push(note);
        }
        byTarget.set(target, notes);
      }
    }

    return byTarget;
  }

  async findByTitle(campaignId: string, title: string): Promise<Note[]> {
    const records = await prisma.note.findMany({
      where: {
        campaignId,
        title,
        deletedAt: null,
      },
      include: { recipients: true },
      // Ordered before the cap: a `take` with no order truncates an
      // arbitrary subset, so which rows survive could change between
      // two identical calls.
      orderBy: { createdAt: "asc" },
      // DoS backstop: cap materialization of note-link title matches.
      take: MAX_LIST_RESULTS,
    });

    return records.map(NoteMapper.toDomain);
  }

  async findChildrenPage(
    parentNoteId: string,
    page: { afterId?: string; limit: number },
  ): Promise<Note[]> {
    return findChildrenPage(prisma, parentNoteId, page);
  }

  async create(note: Note): Promise<void> {
    await this.createWithLinks(note, []);
  }

  async update(note: Note): Promise<void> {
    await this.updateWithLinks(note, null);
  }

  async softDelete(note: Note): Promise<boolean> {
    const { count } = await prisma.note.updateMany({
      where: { id: note.Id.toString(), deletedAt: null },
      data: { deletedAt: note.DeletedAt ?? new Date() },
    });
    return count > 0;
  }

  async deleteTree(
    rootId: NoteId,
    shouldDelete: (note: Note) => boolean,
  ): Promise<string[] | null> {
    const root = await prisma.note.findFirst({
      where: { id: rootId.toString(), deletedAt: null },
      select: { campaignId: true },
    });
    if (!root) {
      return null;
    }
    const campaignId = root.campaignId;

    return prisma.$transaction(
      async (tx) => {
        await lockNoteTree(tx, campaignId);
        // Re-read under the lock: a concurrent delete or move may have
        // committed between the lookup above and the lock being granted.
        const locked = await tx.note.findFirst({
          where: { id: rootId.toString(), campaignId, deletedAt: null },
          select: { id: true, parentNoteId: true },
        });
        if (!locked) {
          return null;
        }

        const deleted: string[] = [locked.id];
        const kept: string[] = [];
        let frontier = [locked.id];
        // Level by level; the tree is depth-capped by NoteService, and a
        // cycle (which NoteService prevents) cannot loop because a note is
        // only ever visited once.
        const seen = new Set(frontier);
        while (frontier.length > 0) {
          const children = await tx.note.findMany({
            where: {
              campaignId,
              parentNoteId: { in: frontier },
              deletedAt: null,
            },
            include: { recipients: true },
          });
          frontier = [];
          for (const record of children) {
            if (seen.has(record.id)) continue;
            seen.add(record.id);
            if (shouldDelete(NoteMapper.toDomain(record))) {
              deleted.push(record.id);
              frontier.push(record.id);
            } else {
              kept.push(record.id);
            }
          }
        }

        const now = new Date();
        await tx.note.updateMany({
          where: { id: { in: deleted }, deletedAt: null },
          data: { deletedAt: now },
        });
        await tx.noteLink.deleteMany({
          where: {
            OR: [
              { noteId: { in: deleted } },
              { targetNoteId: { in: deleted } },
            ],
          },
        });
        if (kept.length > 0) {
          // Raw SQL, not updateMany: `updatedAt` is Note's edit-conflict
          // stamp (updateNote's expectedUpdatedAt), and Prisma's @updatedAt
          // would bump it on a re-parent — refusing an author's open edit
          // with "this note changed" when only its folder had.
          await tx.$executeRaw`
            UPDATE "Note" SET "parentNoteId" = ${locked.parentNoteId}
            WHERE id = ANY(${kept}::text[]) AND "deletedAt" IS NULL
          `;
        }
        return deleted;
      },
      { timeout: 15_000 },
    );
  }

  async withMoveLock<T>(
    campaignId: string,
    run: (
      setParent: (noteId: NoteId, parentNoteId: NoteId | null) => Promise<void>,
      tree: NoteTreeReader,
    ) => Promise<T>,
  ): Promise<T> {
    return prisma.$transaction(
      async (tx) => {
        await lockNoteTree(tx, campaignId);
        return run(async (noteId, parentNoteId) => {
          // Raw SQL so the move leaves `updatedAt` (the edit-conflict
          // stamp) alone — see deleteTree's re-parent above.
          const count = await tx.$executeRaw`
            UPDATE "Note" SET "parentNoteId" = ${parentNoteId?.toString() ?? null}
            WHERE id = ${noteId.toString()} AND "campaignId" = ${campaignId}
              AND "deletedAt" IS NULL
          `;
          if (count === 0) {
            throw new NotFoundError("Note not found.");
          }
        }, treeReader(tx));
        // The cycle/depth walk inside `run` reads a subtree level by level.
      },
      { timeout: 15_000 },
    );
  }

  async createWithLinks(
    note: Note,
    links: NoteLink[],
    options: { verifyTree?: (tree: NoteTreeReader) => Promise<void> } = {},
  ): Promise<void> {
    await prisma.$transaction(async (tx) => {
      if (options.verifyTree) {
        await lockNoteTree(tx, note.CampaignId);
        await options.verifyTree(treeReader(tx));
      }
      // A handout's recipients must still be members when it is written —
      // see lockCampaignMembers.
      await lockCampaignMembers(
        tx,
        note.CampaignId,
        recipientIdsOf(note),
        NOTE_RECIPIENTS_GONE_MESSAGE,
      );
      await tx.note.create({ data: this.toCreateData(note) });
      for (const link of links) {
        await tx.noteLink.create({
          data: NoteLinkMapper.toPersistence(link),
        });
      }
    });
  }

  /**
   * Column-scoped and conditional on the note still being live. This used to
   * write every column from the copy read at the start of the request, so an
   * editor save that read the note just before it was deleted wrote
   * `deletedAt: null` back (and recreated the links the delete had removed),
   * and a save racing a move put the old parent back.
   */
  async updateWithLinks(
    note: Note,
    links: NoteLink[] | null,
    options: { expectedUpdatedAt?: Date } = {},
  ): Promise<void> {
    const noteId = note.Id.toString();
    // Only what this request changed, so an autosave of the text cannot put
    // back a visibility or recipient list someone changed meanwhile.
    const columns = NoteMapper.toUpdatableColumns(note);
    const { recipients, ...changed } = {
      recipients: undefined,
      ...NoteMapper.snapshots.changed(note, columns, NoteMapper.writeGroups),
    };

    await prisma.$transaction(async (tx) => {
      // Member rows before the note row. Removing a member takes their member
      // row first and the note rows last (it narrows emptied handouts); taking
      // them here in the opposite order let a handout save and a removal of
      // one of its recipients deadlock, which Postgres resolved by aborting
      // one of them as an internal error.
      if (recipients !== undefined) {
        await lockCampaignMembers(
          tx,
          note.CampaignId,
          recipientIdsOf(note),
          NOTE_RECIPIENTS_GONE_MESSAGE,
        );
      }

      const { count } = await tx.note.updateMany({
        where: {
          id: noteId,
          deletedAt: null,
          ...(options.expectedUpdatedAt
            ? { updatedAt: options.expectedUpdatedAt }
            : {}),
        },
        data: { ...changed, updatedAt: note.UpdatedAt },
      });
      if (count === 0) {
        // The service already compared timestamps on its read; a miss here
        // is a write that landed in between, so say which kind of miss.
        if (options.expectedUpdatedAt) {
          const live = await tx.note.findFirst({
            where: { id: noteId, deletedAt: null },
            select: { id: true },
          });
          if (live) {
            throw new ValidationError(NOTE_CHANGED_MESSAGE);
          }
        }
        throw new NotFoundError("Note not found.");
      }

      // Recipients are replaced wholesale: the domain Note holds the full list.
      if (recipients !== undefined) {
        await tx.noteRecipient.deleteMany({ where: { noteId } });
        if (recipients.length > 0) {
          await tx.noteRecipient.createMany({
            data: recipients.map((userId) => ({ userId, noteId })),
          });
        }
      }

      if (links !== null) {
        await tx.noteLink.deleteMany({ where: { noteId } });
        for (const link of links) {
          await tx.noteLink.create({
            data: NoteLinkMapper.toPersistence(link),
          });
        }
      }
    });
    NoteMapper.snapshots.remember(note, columns);
  }

  private toCreateData(note: Note) {
    return {
      ...NoteMapper.toPersistence(note),
      recipients: { create: NoteMapper.toRecipientCreates(note) },
    };
  }
}
