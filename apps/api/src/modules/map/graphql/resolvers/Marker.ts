import { canViewEntity } from "@campaignos/domain";
import type { Entity, Marker as DomainMarker } from "@campaignos/domain";
import type { GraphQLContext } from "../../../../graphql/context";
import { requireCurrentUser } from "../../../auth/graphql/guards";

// The linked entity can be reached through any query that yields a marker, so
// its visibility is re-checked here against the viewer's own membership — a
// PLAYER/OBSERVER must never see a STORYTELLER/PRIVATE entity via a pin. Both
// `entity` and `entityId` route through this so a hidden link leaks neither the
// object nor its raw id. Cached lookups make the second call free.
async function viewableEntity(
  entityId: string | null,
  context: GraphQLContext,
): Promise<Entity | null> {
  if (!entityId) {
    return null;
  }

  const entity = await context.requestCache.findEntity(entityId);

  if (!entity) {
    return null;
  }

  const currentUser = requireCurrentUser(context);
  const membership = await context.requestCache.getMembership(
    entity.CampaignId,
    currentUser.Id.toString(),
  );

  if (
    !membership ||
    !canViewEntity(entity, membership.Role, currentUser.Id.toString())
  ) {
    return null;
  }

  return entity;
}

export const Marker = {
  id: (marker: DomainMarker) => marker.Id.toString(),
  campaignId: (marker: DomainMarker) => marker.CampaignId,
  mapId: (marker: DomainMarker) => marker.MapId,
  // Null when the linked entity isn't viewable, so the id doesn't leak that a
  // hidden entity is pinned here.
  entityId: async (
    marker: DomainMarker,
    _args: unknown,
    context: GraphQLContext,
  ) =>
    (await viewableEntity(marker.EntityId, context)) ? marker.EntityId : null,
  entity: (marker: DomainMarker, _args: unknown, context: GraphQLContext) =>
    viewableEntity(marker.EntityId, context),
  name: (marker: DomainMarker) => marker.Name,
  lat: (marker: DomainMarker) => marker.Lat,
  lng: (marker: DomainMarker) => marker.Lng,
  description: (marker: DomainMarker) => marker.Description,
  visibility: (marker: DomainMarker) => marker.Visibility,
  createdAt: (marker: DomainMarker) => marker.CreatedAt.toISOString(),
  updatedAt: (marker: DomainMarker) => marker.UpdatedAt.toISOString(),
};
