import { RelationshipVisibility } from "@campaignos/domain";
import type { GraphQLContext } from "../../../../graphql/context";
import { toGraphQLError } from "../../../../graphql/errors";
import { requireCurrentUser } from "../../../auth/graphql/guards";
import {
  requireCampaignWriter,
  requirePlayableCampaign,
} from "../../../campaignMembers/graphql/guards";
import {
  CreateRelationshipDto,
  UpdateRelationshipDto,
} from "../../application/RelationshipService";

export const Mutation = {
  createRelationship: async (
    _parent: unknown,
    args: { input: CreateRelationshipDto },
    context: GraphQLContext,
  ) => {
    try {
      await requireCampaignWriter(context, args.input.campaignId);
      if (args.input.visibility === RelationshipVisibility.TARGETED) {
        // TARGETED reveals to specific players — a scenario workspace has
        // none to reveal to.
        await requirePlayableCampaign(context, args.input.campaignId);
      }
      return await context.relationshipService.createRelationship(args.input);
    } catch (error) {
      toGraphQLError(error);
    }
  },

  updateRelationship: async (
    _parent: unknown,
    args: { input: UpdateRelationshipDto },
    context: GraphQLContext,
  ) => {
    try {
      requireCurrentUser(context);
      const relationship = await context.relationshipService.getRelationship(
        args.input.id,
      );
      await requireCampaignWriter(context, relationship.CampaignId);
      if (args.input.visibility === RelationshipVisibility.TARGETED) {
        await requirePlayableCampaign(context, relationship.CampaignId);
      }
      return await context.relationshipService.updateRelationship(args.input);
    } catch (error) {
      toGraphQLError(error);
    }
  },

  deleteRelationship: async (
    _parent: unknown,
    args: { id: string },
    context: GraphQLContext,
  ) => {
    try {
      requireCurrentUser(context);
      const relationship = await context.relationshipService.getRelationship(
        args.id,
      );
      await requireCampaignWriter(context, relationship.CampaignId);
      await context.relationshipService.deleteRelationship(args.id);
      return true;
    } catch (error) {
      toGraphQLError(error);
    }
  },
};
