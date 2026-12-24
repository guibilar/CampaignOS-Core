import type { MapVisibility } from "./MapVisibility";
import { Territory } from "./Territory";
import { TerritoryId } from "./TerritoryId";
import type { PageQuery } from "./PageQuery";

export interface TerritoryRepository {
  findById(id: TerritoryId): Promise<Territory | null>;

  /**
   * One keyset page of a map's territories, oldest first. Replaces a read
   * capped at 500 rows that silently dropped every territory after the 500th.
   */
  findPageByMap(mapId: string, page: PageQuery): Promise<Territory[]>;

  // Same reverse lookup as MarkerRepository.findByEntity — every territory
  // linked to one entity, across all of the campaign's maps.
  findByEntity(
    entityId: string,
    // Applied to the feature AND the map it sits on (see MapAccess). Omitted
    // or null: every level.
    visibilities?: readonly MapVisibility[] | null,
  ): Promise<Territory[]>;

  create(territory: Territory): Promise<void>;

  update(territory: Territory): Promise<void>;

  delete(id: TerritoryId): Promise<void>;
}
