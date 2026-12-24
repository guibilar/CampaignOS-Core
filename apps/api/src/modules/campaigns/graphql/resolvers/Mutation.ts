import type { GraphQLContext } from "../../../../graphql/context";
import { toGraphQLError } from "../../../../graphql/errors";
import { publishCampaignArchived } from "../../../../graphql/liveOperations";
import {
  requirePasswordSession,
  requireUnrestrictedCredential,
} from "../../../auth/graphql/guards";
import { requireCampaignRole } from "../../../campaignMembers/graphql/guards";
import {
  CreateCampaignDTO,
  UpdateCampaignDTO,
} from "../../application/CampaignService";

export const Mutation = {
  createCampaign: async (
    _parent: unknown,
    args: { input: CreateCampaignDTO },
    context: GraphQLContext,
  ) => {
    try {
      // A campaign-restricted token creating campaigns outside its list is
      // the widening the restriction exists to prevent.
      const currentUser = requireUnrestrictedCredential(context);
      return await context.campaignService.createCampaign({
        input: args.input,
        ownerId: currentUser.Id.toString(),
      });
    } catch (error) {
      toGraphQLError(error);
    }
  },

  updateCampaign: async (
    _parent: unknown,
    args: { input: UpdateCampaignDTO },
    context: GraphQLContext,
  ) => {
    try {
      await requireCampaignRole(
        context,
        args.input.id,
        "MANAGE_CAMPAIGN_SETTINGS",
      );
      return await context.campaignService.updateCampaign(args);
    } catch (error) {
      toGraphQLError(error);
    }
  },

  archiveCampaign: async (
    _parent: unknown,
    args: { id: string },
    context: GraphQLContext,
  ) => {
    try {
      // Same reasoning as transferCampaignOwnership: an API token scoped to
      // this campaign may edit it, but not make it disappear.
      requirePasswordSession(context);
      await requireCampaignRole(context, args.id, "MANAGE_CAMPAIGN_SETTINGS");
      await context.campaignService.archiveCampaign(args.id);
      publishCampaignArchived(context, args.id);
      return true;
    } catch (error) {
      toGraphQLError(error);
    }
  },
};
