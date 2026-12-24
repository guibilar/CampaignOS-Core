import { canViewEntity } from "@campaignos/domain";
import type { Entity, Territory as DomainTerritory } from "@campaignos/domain";
import type { GraphQLContext } from "../../../../graphql/context";
import { requireCurrentUser } from "../../../auth/graphql/guards";

// The linked entity can be reached through any query that yields a territory,
// so its visibility is re-checked here against the viewer's own membership — a
// PLAYER/OBSERVER must never see a STORYTELLER/PRIVATE entity this way. Both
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

export const Territory = {
  id: (territory: DomainTerritory) => territory.Id.toString(),
  campaignId: (territory: DomainTerritory) => territory.CampaignId,
  mapId: (territory: DomainTerritory) => territory.MapId,
  // Null when the linked entity isn't viewable, so the id doesn't leak that a
  // hidden entity is linked to this territory.
  entityId: async (
    territory: DomainTerritory,
    _args: unknown,
    context: GraphQLContext,
  ) =>
    (await viewableEntity(territory.EntityId, context))
      ? territory.EntityId
      : null,
  entity: (
    territory: DomainTerritory,
    _args: unknown,
    context: GraphQLContext,
  ) => viewableEntity(territory.EntityId, context),
  name: (territory: DomainTerritory) => territory.Name,
  type: (territory: DomainTerritory) => territory.Type,
  geometry: (territory: DomainTerritory) => JSON.stringify(territory.Geometry),
  description: (territory: DomainTerritory) => territory.Description,
  visibility: (territory: DomainTerritory) => territory.Visibility,
  createdAt: (territory: DomainTerritory) => territory.CreatedAt.toISOString(),
  updatedAt: (territory: DomainTerritory) => territory.UpdatedAt.toISOString(),
};
