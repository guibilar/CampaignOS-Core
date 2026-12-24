import {
  Attachment,
  AttachmentId,
  AttachmentRepository,
  NotFoundError,
} from "@campaignos/domain";

import { prisma } from "@campaignos/database";
import { AttachmentMapper } from "./AttachmentMapper";
import { MAX_LIST_RESULTS } from "@campaignos/database";

export class PrismaAttachmentRepository implements AttachmentRepository {
  async findById(id: AttachmentId): Promise<Attachment | null> {
    const record = await prisma.attachment.findUnique({
      where: {
        id: id.toString(),
      },
    });

    if (!record) {
      return null;
    }

    return AttachmentMapper.toDomain(record);
  }

  async findByNote(noteId: string): Promise<Attachment[]> {
    const records = await prisma.attachment.findMany({
      where: {
        noteId,
      },
      orderBy: {
        createdAt: "asc",
      },
      take: MAX_LIST_RESULTS,
    });

    return records.map(AttachmentMapper.toDomain);
  }

  async create(attachment: Attachment): Promise<void> {
    await prisma.$transaction(async (tx) => {
      // Only onto a live note, checked under a lock on the note row. The
      // resolver loads the note before the upload streams to disk, and a
      // delete landing in between used to leave an attachment row (and its
      // file, servable to anyone holding the URL) on a note whose attachments
      // the delete had already retired — nothing would ever remove it. FOR
      // SHARE conflicts with the delete's UPDATE of deletedAt, so either the
      // delete waits for this insert and then sweeps it with the rest, or it
      // committed first and this refuses, and the store removes the file.
      const live = await tx.$queryRaw<{ id: string }[]>`
        SELECT id FROM "Note"
        WHERE id = ${attachment.NoteId} AND "deletedAt" IS NULL
        FOR SHARE
      `;
      if (live.length === 0) {
        throw new NotFoundError("Note not found.");
      }
      await tx.attachment.create({
        data: AttachmentMapper.toPersistence(attachment),
      });
    });
  }

  async delete(id: AttachmentId): Promise<void> {
    // deleteMany, not delete: two concurrent deletes both pass the service's
    // findById, and the loser's `delete` would throw P2025 — a masked 500.
    const { count } = await prisma.attachment.deleteMany({
      where: {
        id: id.toString(),
      },
    });

    if (count === 0) {
      throw new NotFoundError("Attachment not found.");
    }
  }
}
