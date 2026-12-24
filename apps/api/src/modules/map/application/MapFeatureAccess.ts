import {
  EntityCategory,
  EntityId,
  EntityRepository,
  GameMapRepository,
  NotFoundError,
  ValidationError,
  canViewMapFeature,
  canViewMapVisibility,
  MapVisibility,
  type CampaignRole,
} from "@campaignos/domain";

/**
 * The checks a map feature (a Marker or a Territory) runs against the map it
 * sits on and the entity it links to. Both services ask the same questions;
 * they differ only in which entity categories a feature may link to and in
 * the noun their error messages use, which is what MapFeatureKind carries.
 */
export interface MapFeatureKind {
  /** Entity categories this kind of feature may be linked to. */
  linkableCategories: readonly EntityCategory[];
  /** The message for an entity outside those categories. */
  notLinkableMessage: string;
  /** The message for a feature that is missing or hidden from the viewer. */
  notFoundMessage: string;
}

// A blank entityId means "not linked". It used to skip the link check (a
// falsy string) and then reach the foreign key as "", a P2003 surfacing as
// an opaque 500 — the same trap the timeline's blank sessionId fell into.
export function normalizeEntityId(
  entityId: string | null | undefined,
): string | null | undefined {
  if (entityId === undefined || entityId === null) {
    return entityId;
  }
  const trimmed = entityId.trim();
  return trimmed === "" ? null : trimmed;
}

export class MapFeatureAccess {
  constructor(
    private readonly mapRepository: GameMapRepository,
    private readonly entityRepository: EntityRepository,
    private readonly kind: MapFeatureKind,
  ) {}

  async requireMapInCampaign(mapId: string, campaignId: string): Promise<void> {
    const map = await this.mapRepository.findById(mapId);

    if (!map) {
      throw new NotFoundError("Map not found.");
    }

    if (map.CampaignId !== campaignId) {
      throw new ValidationError("Map does not belong to this campaign.");
    }
  }

  /**
   * The read-path counterpart of requireMapInCampaign. Deliberately does NOT
   * reuse it: that one distinguishes "no such map" (NotFoundError) from
   * "wrong campaign" (ValidationError), which is the right thing to tell a
   * writer acting inside their own campaign, but on a read it confirms the
   * existence of a map to someone with no right to know. Collapsing both
   * into the same NotFoundError keeps a foreign map id indistinguishable
   * from one that was never there.
   */
  async requireMapReadableInCampaign(
    mapId: string,
    campaignId: string,
    viewerRole: CampaignRole,
  ): Promise<void> {
    const map = await this.mapRepository.findById(mapId);

    // A map hidden from this viewer answers exactly like a foreign one.
    if (
      !map ||
      map.CampaignId !== campaignId ||
      !canViewMapVisibility(map.Visibility, viewerRole)
    ) {
      throw new NotFoundError("Map not found.");
    }
  }

  async requireEntityInCampaign(
    entityId: string,
    campaignId: string,
  ): Promise<void> {
    const entity = await this.entityRepository.findById(
      EntityId.fromString(entityId),
    );

    if (!entity) {
      throw new NotFoundError("Entity not found.");
    }

    if (entity.CampaignId !== campaignId) {
      throw new ValidationError("Entity does not belong to this campaign.");
    }

    if (!this.kind.linkableCategories.includes(entity.Category)) {
      throw new ValidationError(this.kind.notLinkableMessage);
    }
  }

  /**
   * A direct read of one feature: NotFoundError when it, or the map it sits
   * on, is hidden from this viewer — the same answer as one that never
   * existed (see MapAccess.canViewMapFeature).
   */
  async assertFeatureViewable(
    feature: { Visibility: MapVisibility; MapId: string },
    viewerRole: CampaignRole,
  ): Promise<void> {
    if (!canViewMapVisibility(feature.Visibility, viewerRole)) {
      throw new NotFoundError(this.kind.notFoundMessage);
    }
    const map = await this.mapRepository.findById(feature.MapId);
    if (
      !map ||
      !canViewMapFeature(feature.Visibility, map.Visibility, viewerRole)
    ) {
      throw new NotFoundError(this.kind.notFoundMessage);
    }
  }
}
