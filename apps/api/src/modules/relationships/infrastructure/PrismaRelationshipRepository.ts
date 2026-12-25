import {
  FindVisibleRelationshipsPageQuery,
  isStorytellerTier,
  Relationship,
  RelationshipId,
  RelationshipPageCursor,
  RelationshipRepository,
  NotFoundError,
  ValidationError,
} from "@campaignos/domain";

import { prisma, Prisma } from "@campaignos/database";
import { RelationshipMapper } from "./RelationshipMapper";
import { lockCampaignMembers } from "../../campaignMembers/infrastructure/lockCampaignMembers";

const RELATIONSHIP_RECIPIENTS_GONE_MESSAGE =
  "All relationship recipients must be members of the campaign.";

export class PrismaRelationshipRepository implements RelationshipRepository {
  async findById(id: RelationshipId): Promise<Relationship | null> {
    const record = await prisma.relationship.findFirst({
      where: {
        id: id.toString(),
        deletedAt: null,
      },
      include: { recipients: true },
    });

    if (!record) {
      return null;
    }

    return RelationshipMapper.toDomain(record);
  }

  async findVisiblePage(
    query: FindVisibleRelationshipsPageQuery,
  ): Promise<Relationship[]> {
    const { campaignId, viewer, entityId, afterId, limit } = query;
    const and: Prisma.RelationshipWhereInput[] = [];

    if (entityId !== undefined) {
      // Below Storyteller tier an endpoint only counts as "touching" the
      // entity when that side is not concealed. Matching on a concealed side
      // returned the row with that side redacted — to a caller who had just
      // named the entity, which is the very fact the concealment hides.
      and.push(
        isStorytellerTier(viewer.role)
          ? { OR: [{ sourceEntityId: entityId }, { targetEntityId: entityId }] }
          : {
              OR: [
                {
                  sourceEntityId: entityId,
                  OR: [
                    { concealedEndpoint: null },
                    { concealedEndpoint: { not: "SOURCE" } },
                  ],
                },
                {
                  targetEntityId: entityId,
                  OR: [
                    { concealedEndpoint: null },
                    { concealedEndpoint: { not: "TARGET" } },
                  ],
                },
              ],
            },
      );
    }

    // Storyteller tier sees every entity and every level, so neither half can
    // exclude anything. Everyone else needs both halves (see the repository
    // interface): the relationship's own level AND each endpoint.
    if (!isStorytellerTier(viewer.role)) {
      const visibleEntity: Prisma.EntityWhereInput = {
        deletedAt: null,
        OR: [{ visibility: "PUBLIC" }, { ownerUserId: viewer.userId }],
      };
      and.push(
        {
          OR: [
            { visibility: "PUBLIC" },
            {
              visibility: "TARGETED",
              recipients: { some: { userId: viewer.userId } },
            },
          ],
        },
        // A concealed endpoint is redacted in the resolver instead of gating
        // the row, so that side's own entity visibility does not apply.
        {
          OR: [
            { concealedEndpoint: "SOURCE" },
            { source: { is: visibleEntity } },
          ],
        },
        {
          OR: [
            { concealedEndpoint: "TARGET" },
            { target: { is: visibleEntity } },
          ],
        },
      );
    }

    const position =
      afterId !== undefined ? RelationshipPageCursor.tryDecode(afterId) : null;

    if (position) {
      // The cursor names its own position: no row is read, so a hidden,
      // deleted or never-existing edge at that position is all the same to
      // the query, and an edge hidden since the previous page (its endpoint
      // made STORYTELLER, say) doesn't break the next one.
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
      const cursor = await prisma.relationship.findFirst({
        where: { id: afterId, campaignId, AND: [...and] },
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

    const records = await prisma.relationship.findMany({
      where: {
        campaignId,
        deletedAt: null,
        // Never an edge to a soft-deleted entity, at any tier. The entity
        // delete cascades its relationships, but a create that checked the
        // endpoint just before that delete committed lands afterwards and
        // survives it, drawing an edge to a node the graph doesn't have.
        source: { is: { deletedAt: null } },
        target: { is: { deletedAt: null } },
        AND: and,
      },
      include: { recipients: true },
      // id breaks createdAt ties so the keyset cursor never skips or repeats.
      orderBy: [{ createdAt: "asc" }, { id: "asc" }],
      take: limit,
    });

    return records.map(RelationshipMapper.toDomain);
  }

  async existsByEdge(
    campaignId: string,
    sourceEntityId: string,
    targetEntityId: string,
    type: string,
    excludeId?: RelationshipId,
  ): Promise<boolean> {
    const count = await prisma.relationship.count({
      where: {
        campaignId,
        sourceEntityId,
        targetEntityId,
        // Case-insensitive, matching the partial unique index on LOWER(type):
        // "Ally" and "ally" between the same pair are one edge.
        type: { equals: type, mode: "insensitive" },
        deletedAt: null,
        // The row being edited never counts as its own duplicate.
        ...(excludeId ? { id: { not: excludeId.toString() } } : {}),
      },
    });

    return count > 0;
  }

  async create(relationship: Relationship): Promise<void> {
    await withEdgeConflictMapped(() =>
      prisma.$transaction(async (tx) => {
        // Recipients must still be members when the edge is written — see
        // lockCampaignMembers.
        await lockCampaignMembers(
          tx,
          relationship.CampaignId,
          relationship.RecipientIds.map((id) => id.toString()),
          RELATIONSHIP_RECIPIENTS_GONE_MESSAGE,
        );
        await tx.relationship.create({
          data: {
            ...RelationshipMapper.toPersistence(relationship),
            recipients: {
              create: RelationshipMapper.toRecipientCreates(relationship),
            },
          },
        });
      }),
    );
  }

  async deleteByEntity(entityId: string): Promise<number> {
    const result = await prisma.relationship.updateMany({
      where: {
        OR: [{ sourceEntityId: entityId }, { targetEntityId: entityId }],
        deletedAt: null,
      },
      data: { deletedAt: new Date() },
    });

    return result.count;
  }

  // Mapped the same way as create(): an update can now land on the partial
  // unique index too, since both the type and — since endpoints became
  // editable — the source/target of an existing edge can move onto a slot
  // another live relationship already holds. The service checks for that
  // first; this is the race-condition backstop, and without it the collision
  // surfaced as an unmapped Prisma error rather than a validation message.
  async update(relationship: Relationship): Promise<void> {
    const id = relationship.Id.toString();
    const columns = RelationshipMapper.toUpdatableColumns(relationship);
    const { recipients, ...changed } = {
      recipients: undefined,
      ...RelationshipMapper.snapshots.changed(
        relationship,
        columns,
        RelationshipMapper.writeGroups,
      ),
    };

    // Column-scoped and conditional on the row still being live: the whole-row
    // write this replaces put `deletedAt: null` back on an edge an endpoint's
    // delete cascade had just removed, and undid a visibility change made
    // between this request's read and its write.
    await withEdgeConflictMapped(() =>
      prisma.$transaction(async (tx) => {
        // Members before the edge, the order a member removal takes the same
        // rows in. The other way round, the two could each hold what the
        // other waits for.
        if (recipients !== undefined) {
          await lockCampaignMembers(
            tx,
            relationship.CampaignId,
            relationship.RecipientIds.map((id) => id.toString()),
            RELATIONSHIP_RECIPIENTS_GONE_MESSAGE,
          );
        }
        const { count } = await tx.relationship.updateMany({
          where: { id, deletedAt: null },
          data: { ...changed, updatedAt: relationship.UpdatedAt },
        });
        if (count === 0) {
          throw new NotFoundError("Relationship not found.");
        }
        if (recipients !== undefined) {
          await tx.relationshipRecipient.deleteMany({
            where: { relationshipId: id },
          });
          if (recipients.length > 0) {
            await tx.relationshipRecipient.createMany({
              data: recipients.map((userId) => ({
                relationshipId: id,
                userId,
              })),
            });
          }
        }
      }),
    );
    RelationshipMapper.snapshots.remember(relationship, columns);
  }

  async softDelete(relationship: Relationship): Promise<boolean> {
    const { count } = await prisma.relationship.updateMany({
      where: { id: relationship.Id.toString(), deletedAt: null },
      data: { deletedAt: relationship.DeletedAt ?? new Date() },
    });
    return count > 0;
  }
}

async function withEdgeConflictMapped<T>(write: () => Promise<T>): Promise<T> {
  try {
    return await write();
  } catch (error) {
    if (
      error instanceof Prisma.PrismaClientKnownRequestError &&
      error.code === "P2002"
    ) {
      throw new ValidationError(
        "A relationship of this type already exists between these entities.",
      );
    }
    throw error;
  }
}
