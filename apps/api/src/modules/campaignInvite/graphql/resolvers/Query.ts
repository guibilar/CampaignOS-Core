import { DELETED_DISPLAY_NAME, User } from "@campaignos/domain";
import type { GraphQLContext } from "../../../../graphql/context";
import { toGraphQLError } from "../../../../graphql/errors";
import { requireWithinRateLimit } from "../../../../graphql/rateLimitGuard";
import { AUTH_RATE_LIMIT, AUTH_RATE_WINDOW_MS } from "../../../../config/env";
import { requireCampaignRole } from "../../../campaignMembers/graphql/guards";

export const Query = {
  campaignInvites: async (
    _parent: unknown,
    args: { campaignId: string },
    context: GraphQLContext,
  ) => {
    try {
      await requireCampaignRole(context, args.campaignId, "MANAGE_MEMBERS");
      return await context.campaignInviteService.listInvites(args.campaignId);
    } catch (error) {
      toGraphQLError(error);
    }
  },

  campaignInviteByToken: async (
    _parent: unknown,
    args: { token: string },
    context: GraphQLContext,
  ) => {
    // The try/catch exists for the throttle: this resolver returns null
    // rather than throwing for every not-found case, so it had nothing to
    // map before. RateLimitError is a domain error and needs converting, or
    // it escapes as an unhandled fault and Yoga masks it into a generic
    // "unexpected error" instead of TOO_MANY_REQUESTS.
    try {
      // Deliberately unguarded — the accept page has to render the
      // invitee's address before they have an account to authenticate with,
      // so the token is the credential. That makes it an unauthenticated
      // lookup returning a real email address, which should at least be
      // bounded.
      await requireWithinRateLimit(context, [
        {
          scope: "campaignInviteByToken:ip",
          value: context.clientIp,
          limit: AUTH_RATE_LIMIT,
          windowMs: AUTH_RATE_WINDOW_MS,
        },
      ]);

      const invite = await context.campaignInviteService.getInviteByToken(
        args.token,
      );
      if (!invite) {
        return null;
      }

      const [campaign, invitedUser] = await Promise.all([
        context.campaignService.getCampaignById(invite.CampaignId),
        context.userRepository.findById(invite.InvitedUserId),
      ]);
      if (!campaign || !invitedUser) {
        return null;
      }

      return {
        campaignName: campaign.Name,
        invitedUserId: invitedUser.Id.toString(),
        invitedUserDisplayName: invitedUser.isDeleted()
          ? DELETED_DISPLAY_NAME
          : invitedUser.DisplayName,
        invitedUserAvatarUrl: invitedUser.isDeleted()
          ? null
          : invitedUser.AvatarUrl,
        role: invite.Role,
      };
    } catch (error) {
      toGraphQLError(error);
    }
  },

  userByCampaignOsNumber: async (
    _parent: unknown,
    args: { campaignId: string; campaignOsNumber: string },
    context: GraphQLContext,
  ) => {
    try {
      const membership = await requireCampaignRole(
        context,
        args.campaignId,
        "MANAGE_MEMBERS",
      );

      const normalized = User.normalizeCampaignOsNumber(args.campaignOsNumber);

      // Rate-limited the same as createCampaignInvite: role-gated, but a
      // campaign manager could otherwise use this as a free oracle to probe
      // which numbers have accounts.
      await requireWithinRateLimit(context, [
        {
          scope: "userByCampaignOsNumber:user",
          value: membership.UserId.toString(),
          limit: AUTH_RATE_LIMIT,
          windowMs: AUTH_RATE_WINDOW_MS,
        },
        {
          scope: "userByCampaignOsNumber:ip",
          value: context.clientIp,
          limit: AUTH_RATE_LIMIT,
          windowMs: AUTH_RATE_WINDOW_MS,
        },
      ]);

      const user =
        await context.userRepository.findByCampaignOsNumber(normalized);

      return user && !user.isDeleted() ? user : null;
    } catch (error) {
      toGraphQLError(error);
    }
  },
};
