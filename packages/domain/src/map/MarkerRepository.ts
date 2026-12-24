import type { MapVisibility } from "./MapVisibility";
import { Marker } from "./Marker";
import { MarkerId } from "./MarkerId";
import type { PageQuery } from "./PageQuery";

export interface MarkerRepository {
  findById(id: MarkerId): Promise<Marker | null>;

  /**
   * One keyset page of a map's pins, oldest first. Replaces a read capped at
   * 500 rows that silently dropped every pin after the 500th.
   */
  findPageByMap(mapId: string, page: PageQuery): Promise<Marker[]>;

  // Every pin for one entity, across all of the campaign's maps — the
  // reverse of the entityId link, so an entity can answer "where am I on
  // the maps?" without the caller already knowing which map to look in.
  findByEntity(
    entityId: string,
    // Applied to the feature AND the map it sits on (see MapAccess). Omitted
    // or null: every level.
    visibilities?: readonly MapVisibility[] | null,
  ): Promise<Marker[]>;

  create(marker: Marker): Promise<void>;

  update(marker: Marker): Promise<void>;

  delete(id: MarkerId): Promise<void>;
}
