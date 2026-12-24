import type { Campaign } from "@campaignos/domain";

import type { GraphQLContext } from "../../../../graphql/context";
import { toGraphQLError } from "../../../../graphql/errors";
import { requireCurrentUser } from "../../../auth/graphql/guards";
import { requireCampaignMember } from "../../../campaignMembers/graphql/guards";

/**
 * Narrows a listing to what the presented credential may reach.
 *
 * requireCampaignMember covers every resolver that names a campaign, but a
 * listing names none — so without this a campaign-restricted API token could
 * still read back the name of every campaign its owner belongs to, which is
 * most of what restricting it was supposed to hide. Unrestricted tokens and
 * password sessions pass through untouched.
 */
function withinTokenScope(
  campaigns: Campaign[],
  context: GraphQLContext,
): Campaign[] {
  const allowed = context.tokenScope?.campaignIds;

  if (!allowed || allowed.length === 0) {
    return campaigns;
  }

  return campaigns.filter((campaign) =>
    allowed.includes(campaign.Id.toString()),
  );
}

export const Query = {
  campaign: async (
    _parent: unknown,
    args: { id: string },
    context: GraphQLContext,
  ) => {
    try {
      await requireCampaignMember(context, args.id);
      return await context.campaignService.getCampaignById(args.id);
    } catch (error) {
      toGraphQLError(error);
    }
  },

  campaigns: async (
    _parent: unknown,
    _args: unknown,
    context: GraphQLContext,
  ) => {
    try {
      const currentUser = requireCurrentUser(context);
      return withinTokenScope(
        await context.campaignService.listCampaigns(currentUser.Id.toString()),
        context,
      );
    } catch (error) {
      toGraphQLError(error);
    }
  },

  myScenarios: async (
    _parent: unknown,
    _args: unknown,
    context: GraphQLContext,
  ) => {
    try {
      const currentUser = requireCurrentUser(context);
      return withinTokenScope(
        await context.campaignService.listScenarios(currentUser.Id.toString()),
        context,
      );
    } catch (error) {
      toGraphQLError(error);
    }
  },
};
