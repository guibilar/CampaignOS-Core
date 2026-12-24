import { Marker, MarkerId } from "@campaignos/domain";
import { PersistedSnapshots } from "@campaignos/database";
import type { Marker as PrismaMarker } from "@campaignos/database";

export class MarkerMapper {
  /** See PersistedSnapshots: lets an update write only what it changed. */
  static readonly snapshots = new PersistedSnapshots<Marker>();

  static toDomain(record: PrismaMarker): Marker {
    const marker = Marker.rehydrate({
      id: MarkerId.fromString(record.id),
      campaignId: record.campaignId,
      mapId: record.mapId,
      name: record.name,
      lat: record.lat,
      lng: record.lng,
      description: record.description,
      entityId: record.entityId,
      visibility: record.visibility,
      createdAt: record.createdAt,
      updatedAt: record.updatedAt,
    });
    return MarkerMapper.snapshots.remember(
      marker,
      MarkerMapper.toUpdatableColumns(marker),
    );
  }

  /** What an update may write — never id, campaignId, mapId or createdAt. */
  static toUpdatableColumns(marker: Marker) {
    return {
      name: marker.Name,
      lat: marker.Lat,
      lng: marker.Lng,
      description: marker.Description,
      entityId: marker.EntityId,
      visibility: marker.Visibility,
    };
  }

  static toPersistence(marker: Marker) {
    return {
      id: marker.Id.toString(),
      campaignId: marker.CampaignId,
      mapId: marker.MapId,
      name: marker.Name,
      lat: marker.Lat,
      lng: marker.Lng,
      description: marker.Description,
      entityId: marker.EntityId,
      visibility: marker.Visibility,
      createdAt: marker.CreatedAt,
      updatedAt: marker.UpdatedAt,
    };
  }
}
