import type { Entity as DomainEntity } from "@campaignos/domain";
import type { GraphQLContext } from "../../../../graphql/context";
import { toGraphQLError } from "../../../../graphql/errors";
import { requireCampaignMember } from "../../../campaignMembers/graphql/guards";

// Map pins an entity appears on, resolved from the entity rather than from a
// map — see schema/Entity.graphql. Membership is re-checked here for the
// same reason the map queries check it: these fields can be reached through
// any query that yields an Entity, and only a member of that entity's
// campaign may see where it sits on the maps.
export const Entity = {
  markers: async (
    entity: DomainEntity,
    _args: unknown,
    context: GraphQLContext,
  ) => {
    try {
      const membership = await requireCampaignMember(
        context,
        entity.CampaignId,
      );
      return await context.markerService.listMarkersForEntity(
        entity.Id.toString(),
        membership.Role,
      );
    } catch (error) {
      toGraphQLError(error);
    }
  },

  territories: async (
    entity: DomainEntity,
    _args: unknown,
    context: GraphQLContext,
  ) => {
    try {
      const membership = await requireCampaignMember(
        context,
        entity.CampaignId,
      );
      return await context.territoryService.listTerritoriesForEntity(
        entity.Id.toString(),
        membership.Role,
      );
    } catch (error) {
      toGraphQLError(error);
    }
  },
};
