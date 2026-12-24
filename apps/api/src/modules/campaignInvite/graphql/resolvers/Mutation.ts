import type { GraphQLContext } from "../../../../graphql/context";
import { toGraphQLError } from "../../../../graphql/errors";
import { requireWithinRateLimit } from "../../../../graphql/rateLimitGuard";
import {
  AUTH_RATE_LIMIT,
  AUTH_RATE_WINDOW_MS,
  EMAIL_RATE_LIMIT,
  EMAIL_RATE_WINDOW_MS,
} from "../../../../config/env";
import {
  requireCampaignRole,
  requirePlayableCampaign,
} from "../../../campaignMembers/graphql/guards";
import { requireCurrentUser } from "../../../auth/graphql/guards";
import type { CreateCampaignInviteDto } from "../../application/CampaignInviteService";

export const Mutation = {
  createCampaignInvite: async (
    _parent: unknown,
    args: { input: CreateCampaignInviteDto },
    context: GraphQLContext,
  ) => {
    try {
      const membership = await requireCampaignRole(
        context,
        args.input.campaignId,
        "MANAGE_MEMBERS",
      );
      await requirePlayableCampaign(context, args.input.campaignId);

      // Sends mail to whichever account's CampaignOS number the caller
      // supplies. Role-gated, so this is throttling an authenticated user
      // rather than the open internet — but a campaign manager can still
      // point it at anyone with an account, and every send costs real money
      // on the Resend account.
      await requireWithinRateLimit(context, [
        {
          scope: "campaignInvite:user",
          value: membership.UserId.toString(),
          limit: EMAIL_RATE_LIMIT,
          windowMs: EMAIL_RATE_WINDOW_MS,
        },
        {
          scope: "campaignInvite:ip",
          value: context.clientIp,
          limit: EMAIL_RATE_LIMIT,
          windowMs: EMAIL_RATE_WINDOW_MS,
        },
      ]);

      return await context.campaignInviteService.createInvite(
        args.input,
        membership.UserId.toString(),
      );
    } catch (error) {
      toGraphQLError(error);
    }
  },

  revokeCampaignInvite: async (
    _parent: unknown,
    args: { campaignId: string; inviteId: string },
    context: GraphQLContext,
  ) => {
    try {
      await requireCampaignRole(context, args.campaignId, "MANAGE_MEMBERS");
      await context.campaignInviteService.revokeInvite(
        args.campaignId,
        args.inviteId,
      );
      return true;
    } catch (error) {
      toGraphQLError(error);
    }
  },

  acceptCampaignInvite: async (
    _parent: unknown,
    args: { token: string },
    context: GraphQLContext,
  ) => {
    try {
      const currentUser = requireCurrentUser(context);

      // Redeeming a token by guessing it is bounded by nothing else: the
      // invite carries no attempt counter and no lockout, so — exactly as
      // for resetPassword and confirmEmailChange — this limiter is the only
      // cap on how many guesses a caller gets at somebody else's invite.
      // Keyed on the account as well as the IP, since this one is
      // authenticated: a shared NAT shouldn't let one member spend a
      // colleague's budget, and rotating IPs shouldn't buy an account extra
      // guesses.
      await requireWithinRateLimit(context, [
        {
          scope: "acceptCampaignInvite:user",
          value: currentUser.Id.toString(),
          limit: AUTH_RATE_LIMIT,
          windowMs: AUTH_RATE_WINDOW_MS,
        },
        {
          scope: "acceptCampaignInvite:ip",
          value: context.clientIp,
          limit: AUTH_RATE_LIMIT,
          windowMs: AUTH_RATE_WINDOW_MS,
        },
      ]);

      return await context.campaignInviteService.acceptInvite(
        args.token,
        currentUser,
        context.tokenScope?.campaignIds,
      );
    } catch (error) {
      toGraphQLError(error);
    }
  },
};
