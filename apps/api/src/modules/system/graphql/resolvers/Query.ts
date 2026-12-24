import type { GraphQLContext } from "../../../../graphql/context";
import { toGraphQLError } from "../../../../graphql/errors";
import { requireCampaignMember } from "../../../campaignMembers/graphql/guards";

export const Query = {
  campaignSystem: async (
    _parent: unknown,
    args: { campaignId: string },
    context: GraphQLContext,
  ) => {
    try {
      // Membership rather than an unguarded read: which system a campaign
      // runs is campaign data, and it flows through the same
      // API-token campaign restriction every other campaign-scoped resolver
      // does.
      await requireCampaignMember(context, args.campaignId);

      const campaign = await context.campaignService.getCampaignById(
        args.campaignId,
      );

      return context.systemSchemaService.describe(campaign?.SystemId ?? null);
    } catch (error) {
      toGraphQLError(error);
    }
  },
};
