import { randomUUID } from "node:crypto";
import {
  type ChatMessageCursor,
  type ChatReadRepository,
  decodeChatMessageCursor,
  encodeChatMessageCursor,
} from "@campaignos/domain";

import { prisma } from "@campaignos/database";

export class PrismaChatReadRepository implements ChatReadRepository {
  async find(
    campaignId: string,
    userId: string,
  ): Promise<ChatMessageCursor | null> {
    const record = await prisma.chatRead.findUnique({
      where: { campaignId_userId: { campaignId, userId } },
    });

    if (!record) {
      return null;
    }

    // A stored cursor this process cannot parse is a row written by a
    // different encoding, not a client mistake — treat it as "never read"
    // rather than failing every unread count from here on.
    try {
      return decodeChatMessageCursor(record.cursor);
    } catch {
      return null;
    }
  }

  async save(
    campaignId: string,
    userId: string,
    cursor: ChatMessageCursor,
  ): Promise<void> {
    const encoded = encodeChatMessageCursor(cursor);

    // One statement, so "only ever forward" holds against a concurrent save:
    // the service's read-compare-write left a window in which two requests
    // both passed the comparison and the older position landed last.
    // The encoded cursor — a fixed-width ISO timestamp, "|", then the id —
    // orders as a byte string exactly as compareChatMessageCursors orders the
    // tuple, so COLLATE "C" makes the database's comparison that same one
    // whatever the column's own collation is.
    await prisma.$executeRaw`
      INSERT INTO "ChatRead" ("id", "campaignId", "userId", "cursor", "updatedAt")
      VALUES (${randomUUID()}, ${campaignId}, ${userId}, ${encoded}, NOW())
      ON CONFLICT ("campaignId", "userId") DO UPDATE
        SET "cursor" = EXCLUDED."cursor", "updatedAt" = NOW()
        WHERE "ChatRead"."cursor" COLLATE "C" < EXCLUDED."cursor" COLLATE "C"
    `;
  }
}
