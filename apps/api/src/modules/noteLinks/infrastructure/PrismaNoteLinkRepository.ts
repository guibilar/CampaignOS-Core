import { NoteLink, NoteLinkRepository } from "@campaignos/domain";

import { prisma } from "@campaignos/database";
import { NoteLinkMapper } from "./NoteLinkMapper";
import { MAX_LIST_RESULTS } from "@campaignos/database";

export class PrismaNoteLinkRepository implements NoteLinkRepository {
  async findByNote(noteId: string): Promise<NoteLink[]> {
    const records = await prisma.noteLink.findMany({
      where: { noteId },
      // Ordered before the cap: a `take` with no order truncates an
      // arbitrary subset, so which rows survive could change between
      // two identical calls. The id tiebreak matches findByNotes: links
      // written in one replace share a createdAt, and without it the two
      // reads could disagree on their order.
      orderBy: [{ createdAt: "asc" }, { id: "asc" }],
      take: MAX_LIST_RESULTS,
    });

    return records.map(NoteLinkMapper.toDomain);
  }

  async findByNotes(noteIds: string[]): Promise<Map<string, NoteLink[]>> {
    const byNote = new Map<string, NoteLink[]>();

    if (noteIds.length === 0) {
      return byNote;
    }

    // Ordered as findByNote orders one note's links; grouped and capped per
    // note in memory, so each list is exactly what the single read returns.
    const records = await prisma.noteLink.findMany({
      where: { noteId: { in: noteIds } },
      orderBy: [{ createdAt: "asc" }, { id: "asc" }],
    });

    for (const record of records) {
      const links = byNote.get(record.noteId) ?? [];

      if (links.length < MAX_LIST_RESULTS) {
        links.push(NoteLinkMapper.toDomain(record));
      }
      byNote.set(record.noteId, links);
    }

    return byNote;
  }

  async replaceForNote(noteId: string, links: NoteLink[]): Promise<void> {
    await prisma.$transaction([
      prisma.noteLink.deleteMany({ where: { noteId } }),
      ...links.map((link) =>
        prisma.noteLink.create({ data: NoteLinkMapper.toPersistence(link) }),
      ),
    ]);
  }

  async deleteByNote(noteId: string): Promise<void> {
    await prisma.noteLink.deleteMany({
      where: { OR: [{ noteId }, { targetNoteId: noteId }] },
    });
  }

  async deleteByTargetEntity(entityId: string): Promise<void> {
    await prisma.noteLink.deleteMany({
      where: { targetEntityId: entityId },
    });
  }
}
