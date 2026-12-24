import type { EntityFieldValue } from "@campaignos/plugin-sdk";
import type { GraphQLContext } from "../../../../graphql/context";
import { parseRequiredDate } from "../../../../graphql/dateInput";
import { toGraphQLError } from "../../../../graphql/errors";
import { requireCurrentUser } from "../../../auth/graphql/guards";
import {
  requireCampaignMember,
  requireCampaignWriter,
} from "../../../campaignMembers/graphql/guards";

export const Mutation = {
  submitSheetChangeRequest: async (
    _parent: unknown,
    args: {
      input: {
        entityId: string;
        extensionValues: Record<string, EntityFieldValue>;
      };
    },
    context: GraphQLContext,
  ) => {
    try {
      const currentUser = requireCurrentUser(context);
      const entity = await context.entityService.getEntity(args.input.entityId);
      // Membership (and token scope) only — the ownership check is the
      // service's, where the MCP path also lands.
      await requireCampaignMember(context, entity.CampaignId);

      return await context.sheetChangeRequestService.submit(
        args.input.entityId,
        args.input.extensionValues,
        currentUser.Id.toString(),
      );
    } catch (error) {
      toGraphQLError(error);
    }
  },

  approveSheetChangeRequest: async (
    _parent: unknown,
    args: { id: string; expectedUpdatedAt?: string | null },
    context: GraphQLContext,
  ) => {
    try {
      requireCurrentUser(context);
      const request = await context.sheetChangeRequestService.getRequest(
        args.id,
      );
      const membership = await requireCampaignWriter(
        context,
        request.CampaignId,
      );

      return await context.sheetChangeRequestService.approve(
        args.id,
        membership.UserId.toString(),
        args.expectedUpdatedAt == null
          ? undefined
          : parseRequiredDate(args.expectedUpdatedAt, "expectedUpdatedAt"),
      );
    } catch (error) {
      toGraphQLError(error);
    }
  },

  rejectSheetChangeRequest: async (
    _parent: unknown,
    args: { id: string; expectedUpdatedAt?: string | null },
    context: GraphQLContext,
  ) => {
    try {
      requireCurrentUser(context);
      const request = await context.sheetChangeRequestService.getRequest(
        args.id,
      );
      const membership = await requireCampaignWriter(
        context,
        request.CampaignId,
      );

      return await context.sheetChangeRequestService.reject(
        args.id,
        membership.UserId.toString(),
        args.expectedUpdatedAt == null
          ? undefined
          : parseRequiredDate(args.expectedUpdatedAt, "expectedUpdatedAt"),
      );
    } catch (error) {
      toGraphQLError(error);
    }
  },
};
