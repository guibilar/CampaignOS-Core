import type { GraphQLContext } from "../../../../graphql/context";
import { toGraphQLError } from "../../../../graphql/errors";
import { requireCampaignMember } from "../../../campaignMembers/graphql/guards";

export const Query = {
  campaignTags: async (
    _parent: unknown,
    args: { campaignId: string },
    context: GraphQLContext,
  ) => {
    try {
      const membership = await requireCampaignMember(context, args.campaignId);
      // Scoped to the tags on entities this viewer can see. This used to
      // return the whole vocabulary to every member (KAN-238's accepted
      // risk), which handed a Player the names written onto entities hidden
      // from them. Writers still get every tag, so the autocomplete they
      // author against is unchanged.
      return await context.tagService.listCampaignTags(args.campaignId, {
        userId: membership.UserId.toString(),
        role: membership.Role,
      });
    } catch (error) {
      toGraphQLError(error);
    }
  },
};
