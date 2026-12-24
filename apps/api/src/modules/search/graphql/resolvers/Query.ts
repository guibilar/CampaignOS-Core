import type { SearchResultType } from "@campaignos/domain";
import type { GraphQLContext } from "../../../../graphql/context";
import { toGraphQLError } from "../../../../graphql/errors";
import { requireCampaignMember } from "../../../campaignMembers/graphql/guards";
import { requireWithinRateLimit } from "../../../../graphql/rateLimitGuard";

/**
 * Searches one member may run per window. A search is several full-text
 * scans and refill rounds across five tables, so this is a cost bound rather
 * than an abuse heuristic: the palette debounces at 250ms and a person typing
 * stays far below it, while a script looping on the query no longer can hold
 * the database. Per user, and per address so a script cannot multiply it by
 * cycling accounts.
 *
 * The address bucket is a multiple of the user one, not equal to it: a table
 * playing in one room shares one public address (one Wi-Fi, one NAT), and an
 * equal cap meant five players searching at an ordinary pace throttled each
 * other. Five members' worth still caps a single machine far below what
 * holding the database would take.
 */
export const SEARCH_RATE_LIMIT = 120;
export const SEARCH_IP_RATE_LIMIT_MULTIPLIER = 5;
export const SEARCH_IP_RATE_LIMIT =
  SEARCH_RATE_LIMIT * SEARCH_IP_RATE_LIMIT_MULTIPLIER;
export const SEARCH_RATE_WINDOW_MS = 60 * 1000;

export const Query = {
  searchCampaign: async (
    _parent: unknown,
    args: {
      campaignId: string;
      query: string;
      types?: SearchResultType[] | null;
      limit?: number | null;
    },
    context: GraphQLContext,
  ) => {
    try {
      // The only gate here. Everything past this point is per-hit and lives
      // in SearchService, because "may this member read this campaign" and
      // "may this member read this note" are different questions and only the
      // first one can be answered at the door.
      const membership = await requireCampaignMember(context, args.campaignId);

      // After the membership check, as for chat and dice: an outsider must
      // not be able to spend a member's budget.
      await requireWithinRateLimit(context, [
        {
          scope: "searchCampaign:user",
          value: membership.UserId.toString(),
          limit: SEARCH_RATE_LIMIT,
          windowMs: SEARCH_RATE_WINDOW_MS,
        },
        {
          scope: "searchCampaign:ip",
          value: context.clientIp,
          limit: SEARCH_IP_RATE_LIMIT,
          windowMs: SEARCH_RATE_WINDOW_MS,
        },
      ]);

      return await context.searchService.search(
        args.campaignId,
        args.query,
        {
          userId: membership.UserId.toString(),
          role: membership.Role,
        },
        { types: args.types ?? undefined, limit: args.limit ?? undefined },
      );
    } catch (error) {
      toGraphQLError(error);
    }
  },
};
