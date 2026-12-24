import type { GraphQLContext } from "../../../../graphql/context";
import { toGraphQLError } from "../../../../graphql/errors";
import { requireWithinRateLimit } from "../../../../graphql/rateLimitGuard";
import { EMAIL_RATE_LIMIT, EMAIL_RATE_WINDOW_MS } from "../../../../config/env";
import { requireSysAdmin } from "../../../auth/graphql/guards";
import type { CreateAdminInviteDto } from "../../application/AdminInviteService";

export const Mutation = {
  createAdminInvite: async (
    _parent: unknown,
    args: { input: CreateAdminInviteDto },
    context: GraphQLContext,
  ) => {
    try {
      const currentUser = requireSysAdmin(context);

      // SysAdmin-gated, so the narrowest of the three mail paths — but it
      // still sends to an arbitrary address, and a compromised admin
      // session should not be able to empty the Resend quota.
      await requireWithinRateLimit(context, [
        {
          scope: "adminInvite:user",
          value: currentUser.Id.toString(),
          limit: EMAIL_RATE_LIMIT,
          windowMs: EMAIL_RATE_WINDOW_MS,
        },
      ]);

      return await context.adminInviteService.createInvite(
        args.input,
        currentUser.Id.toString(),
        context.clientIp,
      );
    } catch (error) {
      toGraphQLError(error);
    }
  },

  revokeAdminInvite: async (
    _parent: unknown,
    args: { inviteId: string },
    context: GraphQLContext,
  ) => {
    try {
      const currentUser = requireSysAdmin(context);
      await context.adminInviteService.revokeInvite(
        args.inviteId,
        currentUser.Id.toString(),
        context.clientIp,
      );
      return true;
    } catch (error) {
      toGraphQLError(error);
    }
  },
};
