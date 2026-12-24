import {
  isStorytellerTier,
  Tag,
  TagId,
  TagRepository,
  type EntityViewer,
} from "@campaignos/domain";

import { prisma, Prisma } from "@campaignos/database";
import { TagMapper } from "./TagMapper";
import { MAX_LIST_RESULTS } from "@campaignos/database";

function isUniqueConstraintViolation(error: unknown): boolean {
  return (
    error instanceof Prisma.PrismaClientKnownRequestError &&
    error.code === "P2002"
  );
}

export class PrismaTagRepository implements TagRepository {
  async findById(id: TagId): Promise<Tag | null> {
    const record = await prisma.tag.findUnique({
      where: {
        id: id.toString(),
      },
    });

    if (!record) {
      return null;
    }

    return TagMapper.toDomain(record);
  }

  async findByCampaign(campaignId: string): Promise<Tag[]> {
    const records = await prisma.tag.findMany({
      where: {
        campaignId,
      },
      orderBy: {
        name: "asc",
      },
      take: MAX_LIST_RESULTS,
    });

    return records.map(TagMapper.toDomain);
  }

  async findVisibleByCampaign(
    campaignId: string,
    viewer: EntityViewer,
  ): Promise<Tag[]> {
    if (isStorytellerTier(viewer.role)) {
      return this.findByCampaign(campaignId);
    }

    // Same rule as PrismaEntityRepository's visibleToWhere: PUBLIC entities
    // plus the viewer's own, never a soft-deleted one.
    const records = await prisma.tag.findMany({
      where: {
        campaignId,
        entities: {
          some: {
            entity: {
              deletedAt: null,
              OR: [{ visibility: "PUBLIC" }, { ownerUserId: viewer.userId }],
            },
          },
        },
      },
      orderBy: {
        name: "asc",
      },
      take: MAX_LIST_RESULTS,
    });

    return records.map(TagMapper.toDomain);
  }

  async findByCampaignAndName(
    campaignId: string,
    name: string,
  ): Promise<Tag | null> {
    const record = await prisma.tag.findFirst({
      where: {
        campaignId,
        name,
      },
    });

    if (!record) {
      return null;
    }

    return TagMapper.toDomain(record);
  }

  async findByEntity(entityId: string): Promise<Tag[]> {
    const records = await prisma.tag.findMany({
      where: {
        entities: {
          some: {
            entityId,
          },
        },
      },
      // Ordered before the cap: a `take` with no order truncates an
      // arbitrary subset, so which rows survive could change between
      // two identical calls.
      orderBy: { name: "asc" },
      take: MAX_LIST_RESULTS,
    });

    return records.map(TagMapper.toDomain);
  }

  async findByEntities(entityIds: string[]): Promise<Map<string, Tag[]>> {
    const byEntity = new Map<string, Tag[]>();

    if (entityIds.length === 0) {
      return byEntity;
    }

    // One read for every entity, ordered the way findByEntity orders one
    // entity's tags, then grouped and capped per entity in memory.
    const links = await prisma.entityTag.findMany({
      where: { entityId: { in: entityIds } },
      include: { tag: true },
      orderBy: [{ tag: { name: "asc" } }, { tagId: "asc" }],
    });

    for (const link of links) {
      const tags = byEntity.get(link.entityId) ?? [];

      if (tags.length < MAX_LIST_RESULTS) {
        tags.push(TagMapper.toDomain(link.tag));
      }
      byEntity.set(link.entityId, tags);
    }

    return byEntity;
  }

  async create(entity: Tag): Promise<void> {
    try {
      await prisma.tag.create({
        data: TagMapper.toPersistence(entity),
      });
    } catch (error) {
      // Someone else's concurrent create won the (campaignId, name) race —
      // the caller re-fetches by name afterwards, so this is a no-op, not a
      // failure.
      if (!isUniqueConstraintViolation(error)) {
        throw error;
      }
    }
  }

  async attachToEntity(tagId: TagId, entityId: string): Promise<void> {
    try {
      await prisma.entityTag.create({
        data: { tagId: tagId.toString(), entityId },
      });
    } catch (error) {
      // Already attached — a concurrent call won the (entityId, tagId)
      // race, which is the idempotent outcome this method promises.
      if (!isUniqueConstraintViolation(error)) {
        throw error;
      }
    }
  }

  async detachFromEntity(tagId: TagId, entityId: string): Promise<void> {
    await prisma.entityTag.deleteMany({
      where: { tagId: tagId.toString(), entityId },
    });
  }

  async detachAllFromEntity(entityId: string): Promise<void> {
    await prisma.entityTag.deleteMany({ where: { entityId } });
  }
}
