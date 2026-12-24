import { Territory, TerritoryGeometry, TerritoryId } from "@campaignos/domain";
import { PersistedSnapshots } from "@campaignos/database";
import type {
  Territory as PrismaTerritory,
  Prisma,
} from "@campaignos/database";

export class TerritoryMapper {
  /** See PersistedSnapshots: lets an update write only what it changed. */
  static readonly snapshots = new PersistedSnapshots<Territory>();

  static toDomain(record: PrismaTerritory): Territory {
    const territory = Territory.rehydrate({
      id: TerritoryId.fromString(record.id),
      campaignId: record.campaignId,
      mapId: record.mapId,
      name: record.name,
      type: record.type,
      geometry: record.geometry as TerritoryGeometry,
      description: record.description,
      entityId: record.entityId,
      visibility: record.visibility,
      createdAt: record.createdAt,
      updatedAt: record.updatedAt,
    });
    return TerritoryMapper.snapshots.remember(
      territory,
      TerritoryMapper.toUpdatableColumns(territory),
    );
  }

  /** What an update may write — never id, campaignId, mapId or createdAt. */
  static toUpdatableColumns(territory: Territory) {
    return {
      name: territory.Name,
      type: territory.Type,
      geometry: territory.Geometry as Prisma.InputJsonValue,
      description: territory.Description,
      entityId: territory.EntityId,
      visibility: territory.Visibility,
    };
  }

  static toPersistence(territory: Territory) {
    return {
      id: territory.Id.toString(),
      campaignId: territory.CampaignId,
      mapId: territory.MapId,
      name: territory.Name,
      type: territory.Type,
      geometry: territory.Geometry as Prisma.InputJsonValue,
      description: territory.Description,
      entityId: territory.EntityId,
      visibility: territory.Visibility,
      createdAt: territory.CreatedAt,
      updatedAt: territory.UpdatedAt,
    };
  }
}
