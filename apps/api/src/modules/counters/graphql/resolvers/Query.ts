import {
  canViewHiddenCounters,
  filterCountersForRole,
} from "@campaignos/domain";
import type { GraphQLContext } from "../../../../graphql/context";
import { toGraphQLError } from "../../../../graphql/errors";
import { requireCurrentUser } from "../../../auth/graphql/guards";
import { requireCampaignMember } from "../../../campaignMembers/graphql/guards";
import { requireVisibleCounter } from "../guards";

export const Query = {
  /**
   * Reads are member-gated and filtered, where they used to be writer-gated
   * outright.
   *
   * The filter is what makes the looser gate safe, and it runs on the same
   * `canViewCounter` the single-counter path uses — a divergence between them
   * would not be a display bug, it would be a Storyteller's doom clock on a
   * player's screen. Writers pass the filter on every counter, so their view is
   * exactly what it was.
   *
   * Note what is *not* filtered here: the per-step consequences travel on the
   * counters this returns and are redacted per viewer in the field resolvers.
   * Splitting it that way is deliberate — "which clocks may you see" and "may
   * you read what happens at six" are different questions, and answering the
   * second here would mean the list resolver reaching into value objects.
   */
  counters: async (
    _parent: unknown,
    args: { campaignId: string },
    context: GraphQLContext,
  ) => {
    try {
      const membership = await requireCampaignMember(context, args.campaignId);
      // Narrowed in the query, not just after it: the repository caps the
      // list, and a cap applied before the filter let enough hidden counters
      // push every revealed one off a Player's list. The filter below stays
      // as the authority — it is the same rule the single-counter path uses.
      const counters = await context.counterService.listCounters(
        args.campaignId,
        { visibleToPlayersOnly: !canViewHiddenCounters(membership.Role) },
      );

      return filterCountersForRole(counters, membership.Role);
    } catch (error) {
      toGraphQLError(error);
    }
  },

  counter: async (
    _parent: unknown,
    args: { id: string },
    context: GraphQLContext,
  ) => {
    try {
      requireCurrentUser(context);
      const counter = await context.counterService.getCounter(args.id);
      // Membership plus visibility, and a hidden counter comes back as missing
      // rather than forbidden — see the guard.
      await requireVisibleCounter(context, counter);
      return counter;
    } catch (error) {
      toGraphQLError(error);
    }
  },
};
