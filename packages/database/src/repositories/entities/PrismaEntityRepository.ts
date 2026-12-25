import {
  Entity,
  EntityCategory,
  EntityId,
  EntityPageCursor,
  EntityRepository,
  EntityExtensionValues,
  EntitySheetWrite,
  EntityUpdateOptions,
  EntityViewer,
  FindVisibleEntitiesPageQuery,
  isStorytellerTier,
  NotFoundError,
  ValidationError,
} from "@campaignos/domain";

import { prisma } from "../../client";
import { Prisma } from "../../generated/prisma/client";
import { EntityMapper } from "./EntityMapper";
import { MAX_LIST_RESULTS } from "../../limits";
import { closePendingSheetChangeRequests } from "../sheetChangeRequests/closePendingSheetChangeRequests";

/**
 * `canViewEntity` as a where-clause: Storyteller tier sees everything; anyone
 * else sees PUBLIC entities plus the ones they own.
 */
function visibleToWhere(viewer: EntityViewer): Prisma.EntityWhereInput | null {
  if (isStorytellerTier(viewer.role)) {
    return null;
  }

  return {
    OR: [{ visibility: "PUBLIC" }, { ownerUserId: viewer.userId }],
  };
}

export class PrismaEntityRepository implements EntityRepository {
  async findById(id: EntityId): Promise<Entity | null> {
    const record = await prisma.entity.findFirst({
      where: {
        id: id.toString(),
        deletedAt: null,
      },
    });

    if (!record) {
      return null;
    }

    return EntityMapper.toDomain(record);
  }

  async softDeleteWithCascade(entity: Entity): Promise<void> {
    const entityId = entity.Id.toString();

    // Markers, Territories and DiceRolls are deliberately untouched: those are
    // onDelete: SetNull references whose resolvers already treat `entity` as
    // nullable, so a marker survives the deletion of the location it named.
    //
    // Only deletedAt is written, and only on a live row: writing the whole
    // copy this request read would put back anything changed since.
    await prisma.$transaction(async (tx) => {
      const { count } = await tx.entity.updateMany({
        where: { id: entityId, deletedAt: null },
        data: { deletedAt: entity.DeletedAt ?? new Date() },
      });
      if (count === 0) {
        throw new NotFoundError("Entity not found.");
      }
      await tx.noteLink.deleteMany({ where: { targetEntityId: entityId } });
      await tx.relationship.updateMany({
        where: {
          OR: [{ sourceEntityId: entityId }, { targetEntityId: entityId }],
          deletedAt: null,
        },
        data: { deletedAt: new Date() },
      });
      await tx.entityTag.deleteMany({ where: { entityId } });
      await tx.eventParticipant.deleteMany({ where: { entityId } });
      // A request on a deleted character could never be approved (the apply
      // finds no entity), so it would sit in the review queue for good.
      await closePendingSheetChangeRequests(tx, { entityId });
    });
  }

  async findByIds(ids: EntityId[]): Promise<Entity[]> {
    if (ids.length === 0) {
      return [];
    }

    // Same soft-delete filter as findById — a batched hydrate must not
    // resurrect an entity a single lookup would have dropped.
    const records = await prisma.entity.findMany({
      where: {
        id: { in: ids.map((id) => id.toString()) },
        deletedAt: null,
      },
      orderBy: { createdAt: "asc" },
      take: MAX_LIST_RESULTS,
    });

    return records.map(EntityMapper.toDomain);
  }

  async findVisiblePage(
    query: FindVisibleEntitiesPageQuery,
  ): Promise<Entity[]> {
    const { campaignId, viewer, filter, afterId, limit } = query;
    const where: Prisma.EntityWhereInput = {
      campaignId,
      deletedAt: null,
    };
    const and: Prisma.EntityWhereInput[] = [];

    const visible = visibleToWhere(viewer);
    if (visible) {
      and.push(visible);
    }

    if (filter?.type) {
      where.type = filter.type;
    }

    if (filter?.category) {
      where.category = filter.category;
    }

    // `!= null`, not `!== undefined`: the GraphQL filter field is nullable, so
    // an explicit `isPlayerCharacter: null` arrives here and Prisma rejects
    // null on a non-nullable Boolean with an unmapped (500) error. Null means
    // "no filter", same as omitting it.
    if (filter?.isPlayerCharacter != null) {
      where.isPlayerCharacter = filter.isPlayerCharacter;
    }

    if (filter?.nameContains) {
      where.name = { contains: filter.nameContains, mode: "insensitive" };
    }

    if (filter?.tagIds && filter.tagIds.length > 0) {
      where.tags = { some: { tagId: { in: filter.tagIds } } };
    }

    const position =
      afterId !== undefined ? EntityPageCursor.tryDecode(afterId) : null;

    if (position) {
      // The cursor names its own position: no row is read, so a hidden,
      // deleted or never-existing entity at that position is all the same
      // to the query, and a row hidden since the previous page doesn't break
      // the next one.
      and.push({
        OR: [
          { createdAt: { gt: position.createdAt } },
          { createdAt: position.createdAt, id: { gt: position.id } },
        ],
      });
    } else if (afterId !== undefined) {
      // Legacy bare-id cursor. Looked up through the same visibility as the page, and without the
      // deletedAt filter. A row the viewer cannot see is reported exactly like
      // a missing one, so a cursor is not a probe for whether a hidden row
      // exists. A soft-deleted row still marks a valid position, so a list
      // refreshed after a delete (or deleted under someone mid-paging) carries
      // on instead of failing.
      const cursor = await prisma.entity.findFirst({
        where: {
          id: afterId,
          campaignId,
          ...(visible ? { AND: [visible] } : {}),
        },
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

    const records = await prisma.entity.findMany({
      where: { ...where, ...(and.length > 0 ? { AND: and } : {}) },
      // id breaks createdAt ties so the keyset cursor never skips or repeats.
      orderBy: [{ createdAt: "asc" }, { id: "asc" }],
      take: limit,
    });

    return records.map(EntityMapper.toDomain);
  }

  async findVisibleIds(
    campaignId: string,
    viewer: EntityViewer,
  ): Promise<string[]> {
    // Deliberately no `take`: ids only (see EntityRepository.findVisibleIds).
    const visible = visibleToWhere(viewer);
    const records = await prisma.entity.findMany({
      where: {
        campaignId,
        deletedAt: null,
        ...(visible ? { AND: [visible] } : {}),
      },
      select: { id: true },
    });

    return records.map((record) => record.id);
  }

  async existsByName(campaignId: string, name: string): Promise<boolean> {
    const entity = await prisma.entity.findFirst({
      where: {
        campaignId,
        name,
        deletedAt: null,
      },
      select: {
        id: true,
      },
    });

    return entity !== null;
  }

  async findByName(campaignId: string, name: string): Promise<Entity | null> {
    const record = await prisma.entity.findFirst({
      where: {
        campaignId,
        name,
        deletedAt: null,
      },
    });

    if (!record) {
      return null;
    }

    return EntityMapper.toDomain(record);
  }

  async create(entity: Entity): Promise<void> {
    try {
      await prisma.entity.create({
        data: EntityMapper.toPersistence(entity),
      });
    } catch (error) {
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === "P2002"
      ) {
        throw new ValidationError(
          `An entity with the name "${entity.Name}" already exists.`,
        );
      }
      throw error;
    }
  }

  /**
   * Writes only the columns this request changed (EntityMapper.snapshots),
   * never `deletedAt`, and only while the entity is live. Writing the whole
   * row from the copy read at the start of the request un-deleted an entity
   * deleted in between (after the cascade had already removed its
   * relationships and tags) and put back a visibility a Storyteller had just
   * narrowed.
   */
  async update(
    entity: Entity,
    options: EntityUpdateOptions = {},
  ): Promise<void> {
    const entityId = entity.Id.toString();
    const changedData = () => ({
      ...EntityMapper.snapshots.changed(
        entity,
        EntityMapper.toUpdatableColumns(entity),
        EntityMapper.writeGroups,
      ),
      updatedAt: entity.UpdatedAt,
    });
    let data = changedData();
    // The type and category this write was validated with, for a write that
    // sets either: a category change checked against the old type and a type
    // change checked against the old category are each valid, and together
    // they are a pair nobody checked.
    const loadedShape = () => {
      const type = EntityMapper.snapshots.previous(entity, "type");
      const category = EntityMapper.snapshots.previous(entity, "category");
      return ("type" in data || "category" in data) && type !== undefined
        ? { type: type as string, category: category as EntityCategory }
        : {};
    };
    const refuseMissed = async (
      db: Pick<Prisma.TransactionClient, "entity">,
    ) => {
      const live = await db.entity.findFirst({
        where: { id: entityId, deletedAt: null },
        select: { id: true },
      });
      throw live
        ? new ValidationError(ENTITY_TYPE_CHANGED_MESSAGE)
        : new NotFoundError("Entity not found.");
    };
    const writesOwnership =
      "ownerUserId" in data || "isPlayerCharacter" in data;

    if (
      (options.extensionValuesPatch || options.validateAgainstStoredSheet) &&
      !options.sheet
    ) {
      throw new ValidationError(
        "A partial sheet write must go through the sheet lock.",
      );
    }

    try {
      if (!options.sheet && !writesOwnership) {
        const { count } = await prisma.entity.updateMany({
          where: { id: entityId, deletedAt: null, ...loadedShape() },
          data,
        });
        if (count === 0) {
          await refuseMissed(prisma);
        }
      } else {
        await prisma.$transaction(async (tx) => {
          if (options.sheet) {
            // Serializes with SheetChangeRequestService.submit, which takes
            // the same row lock before inserting a request.
            await tx.$queryRaw`
              SELECT "id" FROM "Entity" WHERE "id" = ${entityId} FOR UPDATE
            `;
            await applySheetLock(tx, entityId, options.sheet);
          }

          if (options.validateAgainstStoredSheet) {
            // A whole-sheet write checked against the sheet as stored now,
            // under the row lock above — the copy this request loaded may
            // predate a concurrent patch that answered a createOnly field.
            const row = await tx.entity.findFirst({
              where: { id: entityId, deletedAt: null },
              select: { extensionValues: true, type: true, category: true },
            });
            if (!row) {
              throw new NotFoundError("Entity not found.");
            }
            assertSheetShapeUnchanged(entity, row);
            options.validateAgainstStoredSheet(
              (row.extensionValues ?? {}) as unknown as EntityExtensionValues,
            );
          }

          if (options.extensionValuesPatch) {
            // Merged over the sheet as stored NOW, under the row lock taken
            // above — not over the copy this request loaded — so a
            // concurrent write to other keys is kept rather than overwritten.
            const row = await tx.entity.findFirst({
              where: { id: entityId, deletedAt: null },
              select: { extensionValues: true, type: true, category: true },
            });
            if (!row) {
              throw new NotFoundError("Entity not found.");
            }
            assertSheetShapeUnchanged(entity, row);
            const stored = (row.extensionValues ??
              {}) as unknown as EntityExtensionValues;
            const merged = {
              ...stored,
              ...options.extensionValuesPatch.patch,
            };
            options.extensionValuesPatch.validate(merged, stored);
            entity.setExtensionValues(merged);
            // Always written: whether the merge differs from what this
            // request LOADED says nothing about whether it differs from
            // what is stored now, so the snapshot diff can't decide it.
            data = {
              ...changedData(),
              extensionValues:
                EntityMapper.toUpdatableColumns(entity).extensionValues,
            };
          }

          const { count } = await tx.entity.updateMany({
            where: { id: entityId, deletedAt: null, ...loadedShape() },
            data,
          });
          if (count === 0) {
            await refuseMissed(tx);
          }

          if (writesOwnership) {
            // A proposal belongs to whoever owned the character when it was
            // filed. Once they no longer do, it can't stand: it would keep
            // the sheet locked and block the new owner's own submit.
            const ownerUserId = entity.IsPlayerCharacter
              ? entity.OwnerUserId
              : null;
            await closePendingSheetChangeRequests(tx, {
              entityId,
              ...(ownerUserId ? { requesterUserId: { not: ownerUserId } } : {}),
            });
          }
        });
      }
      EntityMapper.snapshots.remember(
        entity,
        EntityMapper.toPersistence(entity),
      );
    } catch (error) {
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === "P2002"
      ) {
        throw new ValidationError(
          `An entity with the name "${entity.Name}" already exists.`,
        );
      }
      throw error;
    }
  }
}

const ENTITY_TYPE_CHANGED_MESSAGE =
  "This entity's type or category changed; reload and try again";

const SHEET_TYPE_CHANGED_MESSAGE =
  "This sheet changed type; reload and try again";

// The sheet this request validated was the plugin schema for the type and
// category it LOADED. A concurrent retype between that load and this row
// lock means the stored sheet now belongs to another schema — merging or
// checking against it under the old one would write keys the new type does
// not declare. Compared against the loaded snapshot, not the entity's
// current getters: this same write may legitimately be the retype.
function assertSheetShapeUnchanged(
  entity: Entity,
  row: { type: string; category: string },
): void {
  const loadedType =
    EntityMapper.snapshots.previous(entity, "type") ?? entity.Type;
  const loadedCategory =
    EntityMapper.snapshots.previous(entity, "category") ?? entity.Category;
  if (row.type !== loadedType || row.category !== loadedCategory) {
    throw new ValidationError(SHEET_TYPE_CHANGED_MESSAGE);
  }
}

const SHEET_LOCKED_MESSAGE =
  "This character's sheet is locked while a change request from its player is pending — approve or reject it first.";

const SHEET_REQUEST_CHANGED_MESSAGE =
  "This sheet change request changed while you were reviewing it. Reload it and review again.";

// The sheet-lock half of update(), run under the entity's row lock.
async function applySheetLock(
  tx: Prisma.TransactionClient,
  entityId: string,
  sheet: EntitySheetWrite,
): Promise<void> {
  if (sheet.kind === "unlocked") {
    const pending = await tx.sheetChangeRequest.findFirst({
      where: { entityId, status: "PENDING" },
      select: { id: true },
    });
    if (pending) {
      throw new ValidationError(SHEET_LOCKED_MESSAGE);
    }
    return;
  }

  const { count } = await tx.sheetChangeRequest.updateMany({
    where: {
      id: sheet.requestId,
      entityId,
      status: "PENDING",
      updatedAt: sheet.expectedUpdatedAt,
    },
    data: {
      status: "APPROVED",
      reviewerUserId: sheet.reviewerUserId,
      reviewedAt: sheet.reviewedAt,
      updatedAt: sheet.updatedAt,
    },
  });
  if (count === 0) {
    throw new ValidationError(SHEET_REQUEST_CHANGED_MESSAGE);
  }
}
