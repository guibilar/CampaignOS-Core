import {
  Entity,
  EntityCategory,
  EntityExtensionValues,
  EntityId,
  EntityVisibility,
} from "@campaignos/domain";
import type {
  Entity as PrismaEntity,
  Prisma,
} from "../../generated/prisma/client";
import { PersistedSnapshots } from "../shared/persistedSnapshots";

export class EntityMapper {
  /**
   * What the database held for each entity this mapper hydrated, so
   * `PrismaEntityRepository.update` writes only the columns a request
   * actually changed (see PersistedSnapshots).
   */
  static readonly snapshots = new PersistedSnapshots<Entity>();

  static toDomain(record: PrismaEntity): Entity {
    const entity = Entity.rehydrate({
      id: EntityId.fromString(record.id),
      campaignId: record.campaignId,
      type: record.type,
      category: record.category as EntityCategory,
      name: record.name,
      description: record.description,
      icon: record.icon,
      image: record.image,
      color: record.color,
      extensionValues:
        record.extensionValues as unknown as EntityExtensionValues,
      sheetPublic: record.sheetPublic,
      visibility: record.visibility as EntityVisibility,
      isPlayerCharacter: record.isPlayerCharacter,
      hiddenFromGraph: record.hiddenFromGraph,
      ownerUserId: record.ownerUserId,
      createdAt: record.createdAt,
      updatedAt: record.updatedAt,
      deletedAt: record.deletedAt,
    });
    return EntityMapper.snapshots.remember(
      entity,
      EntityMapper.toUpdatableColumns(entity),
    );
  }

  static toPersistence(entity: Entity) {
    return {
      id: entity.Id.toString(),
      campaignId: entity.CampaignId,
      type: entity.Type,
      category: entity.Category,
      name: entity.Name,
      description: entity.Description,
      icon: entity.Icon,
      image: entity.Image,
      color: entity.Color,
      extensionValues:
        entity.ExtensionValues as unknown as Prisma.InputJsonValue,
      sheetPublic: entity.SheetPublic,
      visibility: entity.Visibility,
      isPlayerCharacter: entity.IsPlayerCharacter,
      hiddenFromGraph: entity.HiddenFromGraph,
      ownerUserId: entity.OwnerUserId,
      createdAt: entity.CreatedAt,
      updatedAt: entity.UpdatedAt,
      deletedAt: entity.DeletedAt,
    };
  }

  /**
   * The columns an update may write: everything but the identity, the
   * creation stamp and `deletedAt`, which only the delete path sets.
   */
  /**
   * Columns one domain rule spans — only a CHARACTER can be a player
   * character, only a player character can have an owner, and a CHARACTER
   * can't be hidden from the graph — written together whenever any of them
   * changes (see PersistedSnapshots.changed).
   */
  static readonly writeGroups = [
    ["category", "isPlayerCharacter", "ownerUserId", "hiddenFromGraph"],
  ] as const;

  static toUpdatableColumns(entity: Entity) {
    const all = EntityMapper.toPersistence(entity);
    return {
      type: all.type,
      category: all.category,
      name: all.name,
      description: all.description,
      icon: all.icon,
      image: all.image,
      color: all.color,
      extensionValues: all.extensionValues,
      sheetPublic: all.sheetPublic,
      visibility: all.visibility,
      isPlayerCharacter: all.isPlayerCharacter,
      hiddenFromGraph: all.hiddenFromGraph,
      ownerUserId: all.ownerUserId,
    };
  }
}
