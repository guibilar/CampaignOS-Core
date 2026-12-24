import type { GraphQLContext } from "../../../../graphql/context";
import { toGraphQLError } from "../../../../graphql/errors";
import { publishMembershipEnded } from "../../../../graphql/liveOperations";
import { requirePasswordSession } from "../../../auth/graphql/guards";
import { requireCampaignMember, requireCampaignRole } from "../guards";
import { UpdateCampaignMemberRoleDto } from "../../application/CampaignMemberService";

export const Mutation = {
  removeCampaignMember: async (
    _parent: unknown,
    args: { campaignId: string; userId: string },
    context: GraphQLContext,
  ) => {
    try {
      await requireCampaignRole(context, args.campaignId, "MANAGE_MEMBERS");
      await context.campaignMemberService.removeMember(
        args.campaignId,
        args.userId,
      );
      // The removed member's open desktop is told now, not on its next event.
      publishMembershipEnded(context, args.userId, args.campaignId, "REMOVED");
      return true;
    } catch (error) {
      toGraphQLError(error);
    }
  },

  leaveCampaign: async (
    _parent: unknown,
    args: { campaignId: string },
    context: GraphQLContext,
  ) => {
    try {
      // requireCampaignMember, not MANAGE_MEMBERS — that distinction is the
      // whole point: any member may remove themselves.
      const membership = await requireCampaignMember(context, args.campaignId);

      // The id comes from the verified membership, and there is no userId
      // argument to supply, so this cannot remove anyone but the caller.
      await context.campaignMemberService.leaveCampaign(
        args.campaignId,
        membership.UserId.toString(),
      );
      publishMembershipEnded(
        context,
        membership.UserId.toString(),
        args.campaignId,
        "LEFT",
      );
      return true;
    } catch (error) {
      toGraphQLError(error);
    }
  },

  updateCampaignMemberRole: async (
    _parent: unknown,
    args: { input: UpdateCampaignMemberRoleDto },
    context: GraphQLContext,
  ) => {
    try {
      await requireCampaignRole(
        context,
        args.input.campaignId,
        "MANAGE_MEMBERS",
      );
      return await context.campaignMemberService.updateMemberRole(args.input);
    } catch (error) {
      toGraphQLError(error);
    }
  },

  transferCampaignOwnership: async (
    _parent: unknown,
    args: { campaignId: string; userId: string },
    context: GraphQLContext,
  ) => {
    try {
      // Irreversible and account-level: handing a campaign away is not
      // something a campaign-scoped integration should be able to do.
      requirePasswordSession(context);
      const caller = await requireCampaignRole(
        context,
        args.campaignId,
        "MANAGE_MEMBERS",
      );
      return await context.campaignMemberService.transferOwnership(
        args.campaignId,
        args.userId,
        { expectedOwnerUserId: caller.UserId.toString() },
      );
    } catch (error) {
      toGraphQLError(error);
    }
  },
};
