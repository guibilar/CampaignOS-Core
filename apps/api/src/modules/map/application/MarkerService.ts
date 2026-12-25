import {
  MARKER_LINKABLE_CATEGORIES,
  EntityRepository,
  GameMapRepository,
  Marker,
  MarkerId,
  MarkerRepository,
  NotFoundError,
  PageQuery,
  MapVisibility,
  readableMapVisibilities,
  type CampaignRole,
} from "@campaignos/domain";
import { assertNoNullFields } from "../../../shared/nullableInput";
import { MapFeatureAccess, normalizeEntityId } from "./MapFeatureAccess";

export interface CreateMarkerDto {
  visibility?: MapVisibility;
  campaignId: string;
  mapId: string;
  name: string;
  lat: number;
  lng: number;
  description?: string | null;
  entityId?: string | null;
}

export interface UpdateMarkerDto {
  visibility?: MapVisibility;
  id: string;
  name?: string;
  lat?: number;
  lng?: number;
  description?: string | null;
  entityId?: string | null;
}

export class MarkerService {
  private readonly access: MapFeatureAccess;

  constructor(
    private readonly repository: MarkerRepository,
    entityRepository: EntityRepository,
    mapRepository: GameMapRepository,
  ) {
    this.access = new MapFeatureAccess(mapRepository, entityRepository, {
      linkableCategories: MARKER_LINKABLE_CATEGORIES,
      notLinkableMessage:
        "Marker can only be linked to a LOCATION-category entity.",
      notFoundMessage: "Marker not found.",
    });
  }

  async createMarker(input: CreateMarkerDto): Promise<Marker> {
    const dto = { ...input, entityId: normalizeEntityId(input.entityId) };
    await this.access.requireMapInCampaign(dto.mapId, dto.campaignId);

    if (dto.entityId) {
      await this.access.requireEntityInCampaign(dto.entityId, dto.campaignId);
    }

    const marker = Marker.create(dto);

    await this.repository.create(marker);

    return marker;
  }

  async updateMarker(input: UpdateMarkerDto): Promise<Marker> {
    assertNoNullFields(input, ["name", "lat", "lng", "visibility"]);
    const dto = { ...input, entityId: normalizeEntityId(input.entityId) };
    const marker = await this.getMarker(dto.id);

    if (dto.name !== undefined) {
      marker.rename(dto.name);
    }

    if (dto.lat !== undefined || dto.lng !== undefined) {
      marker.moveTo(dto.lat ?? marker.Lat, dto.lng ?? marker.Lng);
    }

    if (dto.description !== undefined) {
      marker.changeDescription(dto.description);
    }

    if (dto.entityId !== undefined) {
      if (dto.entityId) {
        // The update DTO carries no campaignId, so the campaign of record is
        // the existing aggregate's.
        await this.access.requireEntityInCampaign(
          dto.entityId,
          marker.CampaignId,
        );
      }
      marker.linkEntity(dto.entityId);
    }

    if (dto.visibility !== undefined) {
      marker.changeVisibility(dto.visibility);
    }

    await this.repository.update(marker);

    return marker;
  }

  async deleteMarker(id: string): Promise<void> {
    const markerId = MarkerId.fromString(id);
    const marker = await this.repository.findById(markerId);

    if (!marker) {
      throw new NotFoundError("Marker not found.");
    }

    await this.repository.delete(markerId);
  }

  async getMarker(id: string): Promise<Marker> {
    const marker = await this.repository.findById(MarkerId.fromString(id));

    if (!marker) {
      throw new NotFoundError("Marker not found.");
    }

    return marker;
  }

  /**
   * Takes the campaign as well as the map because the caller's authorization
   * is checked against the campaign, not the map: the resolver only knows
   * that the requester is a member of `campaignId`, so reading by `mapId`
   * alone would return another campaign's markers to anyone who is a member
   * of any campaign at all.
   */
  async listMarkers(
    campaignId: string,
    mapId: string,
    page: PageQuery,
    viewerRole: CampaignRole,
  ): Promise<Marker[]> {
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
  async listMarkersForEntity(
    entityId: string,
    viewerRole: CampaignRole,
  ): Promise<Marker[]> {
    return this.repository.findByEntity(
      entityId,
      readableMapVisibilities(viewerRole),
    );
  }

  /**
   * A direct read of one marker: NotFoundError when it, or the map it sits
   * on, is hidden from this viewer — the same answer as one that never
   * existed (see MapAccess.canViewMapFeature).
   */
  async assertMarkerViewable(
    marker: Marker,
    viewerRole: CampaignRole,
  ): Promise<void> {
    await this.access.assertFeatureViewable(marker, viewerRole);
  }
}
