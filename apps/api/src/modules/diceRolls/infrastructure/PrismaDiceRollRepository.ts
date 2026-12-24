import {
  DiceRoll,
  DiceRollCursor,
  DiceRollId,
  DiceRollLinkedEntityAccess,
  DiceRollPage,
  DiceRollRepository,
  EntityCategory,
  EntityVisibility,
} from "@campaignos/domain";

import { prisma } from "@campaignos/database";
import { DiceRollMapper } from "./DiceRollMapper";

export class PrismaDiceRollRepository implements DiceRollRepository {
  async findById(id: DiceRollId): Promise<DiceRoll | null> {
    const record = await prisma.diceRoll.findUnique({
      where: { id: id.toString() },
    });

    if (!record) {
      return null;
    }

    return DiceRollMapper.toDomain(record);
  }

  async findByCampaignPage(
    campaignId: string,
    before: DiceRollCursor | null,
    limit: number,
    entityId?: string | null,
  ): Promise<DiceRollPage> {
    const records = await prisma.diceRoll.findMany({
      where: {
        campaignId,
        ...(before ? beforeCursor(before) : {}),
        ...(entityId ? { entityId } : {}),
      },
      // The id tiebreak is what makes the tuple cursor total: without it two
      // rolls in the same millisecond have no defined order, and a page could
      // end between them with the second never returned.
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      take: limit + 1,
    });

    return {
      rolls: records.slice(0, limit).map(DiceRollMapper.toDomain),
      hasMore: records.length > limit,
    };
  }

  async findLinkedEntityAccess(
    entityId: string,
  ): Promise<DiceRollLinkedEntityAccess | null> {
    // Deliberately not filtered on deletedAt: this answers for the rolls of an
    // entity that no longer exists in any other read.
    const record = await prisma.entity.findUnique({
      where: { id: entityId },
      select: {
        visibility: true,
        ownerUserId: true,
        category: true,
        sheetPublic: true,
      },
    });

    if (!record) {
      return null;
    }

    return {
      Visibility: record.visibility as EntityVisibility,
      OwnerUserId: record.ownerUserId,
      Category: record.category as EntityCategory,
      SheetPublic: record.sheetPublic,
    };
  }

  async create(diceRoll: DiceRoll): Promise<void> {
    await prisma.diceRoll.create({
      data: DiceRollMapper.toPersistence(diceRoll),
    });
  }
}

// Strictly older than the cursor, compared as a (createdAt, id) tuple. A
// legacy cursor carries no id and keeps the old strict-`<` on createdAt.
function beforeCursor(cursor: DiceRollCursor) {
  if (cursor.id === null) {
    return { createdAt: { lt: cursor.createdAt } };
  }

  return {
    OR: [
      { createdAt: { lt: cursor.createdAt } },
      { createdAt: cursor.createdAt, id: { lt: cursor.id } },
    ],
  };
}
