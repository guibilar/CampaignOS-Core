import type { GraphQLContext } from "../../../../graphql/context";
import { toGraphQLError } from "../../../../graphql/errors";
import { requireCampaignMember } from "../../../campaignMembers/graphql/guards";
import { filterTimersForRole } from "../guards";

export const Query = {
  // Member-gated, not writer-gated — the opposite call to counters. A timer
  // exists to be read by the whole table; what varies per role is which
  // timers, not whether any are readable at all.
  campaignTimers: async (
    _parent: unknown,
    args: { campaignId: string },
    context: GraphQLContext,
  ) => {
    try {
      const membership = await requireCampaignMember(context, args.campaignId);
      const timers = await context.campaignTimerService.listTimers(
        args.campaignId,
      );

      return filterTimersForRole(timers, membership.Role);
    } catch (error) {
      toGraphQLError(error);
    }
  },
};
