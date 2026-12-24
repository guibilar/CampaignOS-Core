import type {
  ChatMessage,
  ChatMessageCursor,
  ChatMessageId,
  ChatMessagePage,
  ChatMessageRepository,
} from "@campaignos/domain";

import { prisma } from "@campaignos/database";
import { ChatMessageMapper } from "./ChatMessageMapper";

// Recipients ride along on every read: a whisper whose recipient rows were
// left behind reads as addressed to nobody, which hides it from the very
// people it was sent to.
const WITH_RECIPIENTS = { recipients: true } as const;

/**
 * Tuple comparison against a `(createdAt, id)` cursor, expressed the only way
 * Prisma's query API can express it: "strictly older", OR "same instant and a
 * lower id". `direction` picks which side of the cursor to take —
 * "older" for paging backwards through history, "newer" for the
 * reconnect catch-up.
 *
 * Prisma also has a `cursor`/`skip` form, but it keys on a single unique
 * column and would sort by id alone; the ordering this feed needs is
 * `createdAt` first with id only breaking ties, so the comparison is written
 * out. See packages/domain's ChatMessageCursor for why the tiebreak exists.
 */
function tupleCompare(cursor: ChatMessageCursor, direction: "older" | "newer") {
  const operator = direction === "older" ? "lt" : "gt";

  return {
    OR: [
      { createdAt: { [operator]: cursor.createdAt } },
      { createdAt: cursor.createdAt, id: { [operator]: cursor.id } },
    ],
  };
}

export class PrismaChatMessageRepository implements ChatMessageRepository {
  async findById(id: ChatMessageId): Promise<ChatMessage | null> {
    const record = await prisma.chatMessage.findUnique({
      where: { id: id.toString() },
      include: WITH_RECIPIENTS,
    });

    return record ? ChatMessageMapper.toDomain(record) : null;
  }

  async findByCampaignPage(
    campaignId: string,
    before: ChatMessageCursor | null,
    limit: number,
  ): Promise<ChatMessagePage> {
    const records = await prisma.chatMessage.findMany({
      where: {
        campaignId,
        ...(before ? tupleCompare(before, "older") : {}),
      },
      include: WITH_RECIPIENTS,
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      // Over-fetch by one so `hasMore` is answered without a second count
      // query — same trick the dice-roll repository uses.
      take: limit + 1,
    });

    return {
      messages: records.slice(0, limit).map(ChatMessageMapper.toDomain),
      hasMore: records.length > limit,
    };
  }

  async findByCampaignSince(
    campaignId: string,
    after: ChatMessageCursor,
    limit: number,
  ): Promise<ChatMessagePage> {
    const records = await prisma.chatMessage.findMany({
      where: {
        campaignId,
        ...tupleCompare(after, "newer"),
      },
      include: WITH_RECIPIENTS,
      // Ascending, unlike the page above: the client appends this straight
      // onto the tail of the feed it already holds, in the order the messages
      // were actually said.
      orderBy: [{ createdAt: "asc" }, { id: "asc" }],
      take: limit + 1,
    });

    return {
      messages: records.slice(0, limit).map(ChatMessageMapper.toDomain),
      hasMore: records.length > limit,
    };
  }

  async findByCampaignRevisedSince(
    campaignId: string,
    since: Date,
    limit: number,
    afterId?: string,
  ): Promise<ChatMessagePage> {
    const records = await prisma.chatMessage.findMany({
      where: {
        campaignId,
        // Resuming a multi-page walk: strictly after the (revisedAt, id) of
        // the last row already returned, in the same tuple order the ORDER BY
        // below uses. The inclusive form further down is only for the first
        // read, measured from a `syncedAt` rather than from a row.
        ...(afterId !== undefined
          ? {
              OR: [
                { revisedAt: { gt: since } },
                { revisedAt: since, id: { gt: afterId } },
              ],
            }
          : {}),
        // Null (never revised) is excluded by the comparison itself — Postgres
        // will not return a row whose column is null for an inequality, which
        // is exactly the behaviour wanted and the reason this needs no
        // explicit guard.
        //
        // Inclusive (`gte`), unlike the message cursor's strict `lt`/`gt`. A
        // strict comparison drops any revision made in the same millisecond as
        // the `syncedAt` the client is measuring from — a real window, since
        // that timestamp is taken while serving a read the same table is being
        // written to, and what falls into it is a retraction that then never
        // reaches that client at all. Re-delivering one the client already has
        // costs nothing instead: the feed merges by id and keeps whichever
        // copy is further along its revision history, so applying the same
        // revision twice is a no-op.
        ...(afterId === undefined ? { revisedAt: { gte: since } } : {}),
      },
      include: WITH_RECIPIENTS,
      // By revision time, not creation time: this feed is ordered by *when the
      // change happened*. The id tiebreak plays the same role it does in the
      // cursor above — revisions made by one moderator clearing a scene will
      // routinely share a millisecond.
      orderBy: [{ revisedAt: "asc" }, { id: "asc" }],
      take: limit + 1,
    });

    return {
      messages: records.slice(0, limit).map(ChatMessageMapper.toDomain),
      hasMore: records.length > limit,
    };
  }

  async create(message: ChatMessage): Promise<void> {
    await prisma.chatMessage.create({
      data: ChatMessageMapper.toPersistence(message),
    });
  }

  async update(message: ChatMessage): Promise<boolean> {
    const { count } = await prisma.chatMessage.updateMany({
      where: { id: message.Id.toString(), deletedAt: null },
      data: ChatMessageMapper.toUpdate(message),
    });

    return count > 0;
  }
}
