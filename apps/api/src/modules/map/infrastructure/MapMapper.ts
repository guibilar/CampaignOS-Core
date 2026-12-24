import { GameMap, GameMapId } from "@campaignos/domain";
import { PersistedSnapshots } from "@campaignos/database";
import type { Map as PrismaMap } from "@campaignos/database";

/** The columns one image upload or removal writes together. */
export const MAP_IMAGE_COLUMNS = [
  "imageUrl",
  "imageFileName",
  "imageMimeType",
  "imageSizeBytes",
  "imageWidth",
  "imageHeight",
] as const;

export class MapMapper {
  /** See PersistedSnapshots: lets an update write only what it changed. */
  static readonly snapshots = new PersistedSnapshots<GameMap>();

  static toDomain(record: PrismaMap): GameMap {
    const map = GameMap.rehydrate({
      id: GameMapId.fromString(record.id),
      campaignId: record.campaignId,
      name: record.name,
      imageUrl: record.imageUrl,
      imageFileName: record.imageFileName,
      imageMimeType: record.imageMimeType,
      imageSizeBytes: record.imageSizeBytes,
      imageWidth: record.imageWidth,
      imageHeight: record.imageHeight,
      visibility: record.visibility,
      createdAt: record.createdAt,
      updatedAt: record.updatedAt,
    });
    return MapMapper.snapshots.remember(map, MapMapper.toUpdatableColumns(map));
  }

  /** What an update may write — never id, campaignId or createdAt. */
  static toUpdatableColumns(map: GameMap) {
    return {
      name: map.Name,
      imageUrl: map.ImageUrl,
      imageFileName: map.ImageFileName,
      imageMimeType: map.ImageMimeType,
      imageSizeBytes: map.ImageSizeBytes,
      imageWidth: map.ImageWidth,
      imageHeight: map.ImageHeight,
      visibility: map.Visibility,
    };
  }

  static toPersistence(map: GameMap) {
    return {
      id: map.Id.toString(),
      campaignId: map.CampaignId,
      name: map.Name,
      imageUrl: map.ImageUrl,
      imageFileName: map.ImageFileName,
      imageMimeType: map.ImageMimeType,
      imageSizeBytes: map.ImageSizeBytes,
      imageWidth: map.ImageWidth,
      imageHeight: map.ImageHeight,
      visibility: map.Visibility,
      createdAt: map.CreatedAt,
      updatedAt: map.UpdatedAt,
    };
  }
}
