import type { GraphQLContext } from "../../../../graphql/context";
import { toGraphQLError } from "../../../../graphql/errors";
import { requireWithinRateLimit } from "../../../../graphql/rateLimitGuard";
import { AUTH_RATE_LIMIT, AUTH_RATE_WINDOW_MS } from "../../../../config/env";
import { requireSysAdmin } from "../../../auth/graphql/guards";

export const Query = {
  adminInvites: async (
    _parent: unknown,
    _args: unknown,
    context: GraphQLContext,
  ) => {
    try {
      requireSysAdmin(context);
      return await context.adminInviteService.listInvites();
    } catch (error) {
      toGraphQLError(error);
    }
  },

  adminInviteByToken: async (
    _parent: unknown,
    args: { token: string },
    context: GraphQLContext,
  ) => {
    // try/catch added with the throttle — see campaignInviteByToken for
    // why a resolver that only ever returned null now needs one.
    try {
      // Same reasoning as campaignInviteByToken: unguarded by design
      // because registration happens before there is an account, so bound
      // it instead.
      await requireWithinRateLimit(context, [
        {
          scope: "adminInviteByToken:ip",
          value: context.clientIp,
          limit: AUTH_RATE_LIMIT,
          windowMs: AUTH_RATE_WINDOW_MS,
        },
      ]);

      const invite = await context.adminInviteService.getInviteByToken(
        args.token,
      );
      if (!invite) {
        return null;
      }

      return { email: invite.Email };
    } catch (error) {
      toGraphQLError(error);
    }
  },
};
