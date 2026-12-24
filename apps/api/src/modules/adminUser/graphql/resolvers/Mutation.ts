import type { GraphQLContext } from "../../../../graphql/context";
import { toGraphQLError } from "../../../../graphql/errors";
import { publishSessionsRevoked } from "../../../../graphql/liveOperations";
import { requireSysAdmin } from "../../../auth/graphql/guards";

export const Mutation = {
  banUser: async (
    _parent: unknown,
    args: { userId: string },
    context: GraphQLContext,
  ) => {
    try {
      const currentUser = requireSysAdmin(context);
      const banned = await context.adminUserService.banUser(
        args.userId,
        currentUser.Id.toString(),
        context.clientIp,
      );
      publishSessionsRevoked(context, args.userId);
      return banned;
    } catch (error) {
      toGraphQLError(error);
    }
  },

  unbanUser: async (
    _parent: unknown,
    args: { userId: string },
    context: GraphQLContext,
  ) => {
    try {
      const currentUser = requireSysAdmin(context);
      return await context.adminUserService.unbanUser(
        args.userId,
        currentUser.Id.toString(),
        context.clientIp,
      );
    } catch (error) {
      toGraphQLError(error);
    }
  },

  promoteToSysAdmin: async (
    _parent: unknown,
    args: { userId: string },
    context: GraphQLContext,
  ) => {
    try {
      const currentUser = requireSysAdmin(context);
      return await context.adminUserService.promoteToSysAdmin(
        args.userId,
        currentUser.Id.toString(),
        context.clientIp,
      );
    } catch (error) {
      toGraphQLError(error);
    }
  },

  demoteFromSysAdmin: async (
    _parent: unknown,
    args: { userId: string },
    context: GraphQLContext,
  ) => {
    try {
      const currentUser = requireSysAdmin(context);
      return await context.adminUserService.demoteFromSysAdmin(
        args.userId,
        currentUser.Id.toString(),
        context.clientIp,
      );
    } catch (error) {
      toGraphQLError(error);
    }
  },

  adminTransferCampaignOwnership: async (
    _parent: unknown,
    args: { campaignId: string; userId: string },
    context: GraphQLContext,
  ) => {
    try {
      const currentUser = requireSysAdmin(context);
      await context.adminCampaignOwnershipService.transferOwnership(
        args.campaignId,
        args.userId,
        currentUser.Id.toString(),
        context.clientIp,
      );
      return true;
    } catch (error) {
      toGraphQLError(error);
    }
  },
};
