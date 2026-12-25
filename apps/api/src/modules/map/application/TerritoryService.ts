import {
  TERRITORY_LINKABLE_CATEGORIES,
  EntityRepository,
  GameMapRepository,
  NotFoundError,
  Territory,
  TerritoryGeometry,
  TerritoryId,
  TerritoryRepository,
  PageQuery,
  MapVisibility,
  readableMapVisibilities,
  type CampaignRole,
} from "@campaignos/domain";
import { assertNoNullFields } from "../../../shared/nullableInput";
import { MapFeatureAccess, normalizeEntityId } from "./MapFeatureAccess";

export interface CreateTerritoryDto {
  visibility?: MapVisibility;
  campaignId: string;
  mapId: string;
  name: string;
  type: string;
  geometry: TerritoryGeometry;
  description?: string | null;
  entityId?: string | null;
}

export interface UpdateTerritoryDto {
  visibility?: MapVisibility;
  id: string;
  name?: string;
  type?: string;
  geometry?: TerritoryGeometry;
  description?: string | null;
  entityId?: string | null;
}

export class TerritoryService {
  private readonly access: MapFeatureAccess;

  constructor(
    private readonly repository: TerritoryRepository,
    entityRepository: EntityRepository,
    mapRepository: GameMapRepository,
  ) {
    this.access = new MapFeatureAccess(mapRepository, entityRepository, {
      linkableCategories: TERRITORY_LINKABLE_CATEGORIES,
      notLinkableMessage:
        "Territory can only be linked to an ORGANIZATION or LOCATION-category entity.",
      notFoundMessage: "Territory not found.",
    });
  }

  async createTerritory(input: CreateTerritoryDto): Promise<Territory> {
    const dto = { ...input, entityId: normalizeEntityId(input.entityId) };
    await this.access.requireMapInCampaign(dto.mapId, dto.campaignId);

    if (dto.entityId) {
      await this.access.requireEntityInCampaign(dto.entityId, dto.campaignId);
    }

    const territory = Territory.create(dto);

    await this.repository.create(territory);

    return territory;
  }

  async updateTerritory(input: UpdateTerritoryDto): Promise<Territory> {
    assertNoNullFields(input, ["name", "type", "geometry", "visibility"]);
    const dto = { ...input, entityId: normalizeEntityId(input.entityId) };
    const territory = await this.getTerritory(dto.id);

    if (dto.name !== undefined) {
      territory.rename(dto.name);
    }

    if (dto.type !== undefined) {
      territory.changeType(dto.type);
    }

    if (dto.geometry !== undefined) {
      territory.changeGeometry(dto.geometry);
    }

    if (dto.description !== undefined) {
      territory.changeDescription(dto.description);
    }

    if (dto.entityId !== undefined) {
      if (dto.entityId) {
        // The update DTO carries no campaignId, so the campaign of record is
        // the existing aggregate's.
        await this.access.requireEntityInCampaign(
          dto.entityId,
          territory.CampaignId,
        );
      }
      territory.linkEntity(dto.entityId);
    }

    if (dto.visibility !== undefined) {
      territory.changeVisibility(dto.visibility);
    }

    await this.repository.update(territory);

    return territory;
  }

  async deleteTerritory(id: string): Promise<void> {
    const territoryId = TerritoryId.fromString(id);
    const territory = await this.repository.findById(territoryId);

    if (!territory) {
      throw new NotFoundError("Territory not found.");
    }

    await this.repository.delete(territoryId);
  }

  async getTerritory(id: string): Promise<Territory> {
    const territory = await this.repository.findById(
      TerritoryId.fromString(id),
    );

    if (!territory) {
      throw new NotFoundError("Territory not found.");
    }

    return territory;
  }

  /**
   * Takes the campaign as well as the map because the caller's authorization
   * is checked against the campaign, not the map: the resolver only knows
   * that the requester is a member of `campaignId`, so reading by `mapId`
   * alone would return another campaign's territories to anyone who is a
   * member of any campaign at all.
   */
  async listTerritories(
    campaignId: string,
    mapId: string,
    page: PageQuery,
    viewerRole: CampaignRole,
  ): Promise<Territory[]> {
    await this.access.requireMapReadableInCampaign(
      mapId,
      campaignId,
      viewerRole,
    );

    return this.repository.findPageByMap(mapId, {
      ...page,
      visibilities: readableMapVisibilities(viewerRole),
    });
  }

  /** Map Appearances: only the ones on maps and at levels the viewer sees. */
  async listTerritoriesForEntity(
    entityId: string,
    viewerRole: CampaignRole,
  ): Promise<Territory[]> {
    return this.repository.findByEntity(
      entityId,
      readableMapVisibilities(viewerRole),
    );
  }

  /**
   * A direct read of one territory: NotFoundError when it, or the map it sits
   * on, is hidden from this viewer — the same answer as one that never
   * existed (see MapAccess.canViewMapFeature).
   */
  async assertTerritoryViewable(
    territory: Territory,
    viewerRole: CampaignRole,
  ): Promise<void> {
    await this.access.assertFeatureViewable(territory, viewerRole);
  }
}
