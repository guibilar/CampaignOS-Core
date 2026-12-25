import {
  canViewEntity,
  ForbiddenError,
  NotFoundError,
} from "@campaignos/domain";
import type { SheetChangeRequestStatus } from "@campaignos/domain";
import type { GraphQLContext } from "../../../../graphql/context";
import { toGraphQLError } from "../../../../graphql/errors";
import { requireCurrentUser } from "../../../auth/graphql/guards";
import {
  requireCampaignMember,
  requireCampaignWriter,
} from "../../../campaignMembers/graphql/guards";

export const Query = {
  sheetChangeRequests: async (
    _parent: unknown,
    args: { campaignId: string; status?: SheetChangeRequestStatus | null },
    context: GraphQLContext,
  ) => {
    try {
      await requireCampaignWriter(context, args.campaignId);

      return await context.sheetChangeRequestService.listForCampaign(
        args.campaignId,
        args.status ?? undefined,
      );
    } catch (error) {
      toGraphQLError(error);
    }
  },

  mySheetChangeRequest: async (
    _parent: unknown,
    args: { entityId: string },
    context: GraphQLContext,
  ) => {
    try {
      // Before the lookup: an anonymous caller must not learn which ids exist.
      requireCurrentUser(context);
      const entity = await context.entityService.getEntity(args.entityId);
      const membership = await requireCampaignMember(
        context,
        entity.CampaignId,
      );

      const pending =
        await context.sheetChangeRequestService.getPendingForEntity(
          args.entityId,
        );

      // Only the requester sees their own pending proposal here — anyone
      // else (including a writer, who has the campaign-wide list) gets null
      // rather than a hint that a request exists.
      if (
        !pending ||
        pending.RequesterUserId !== membership.UserId.toString()
      ) {
        return null;
      }

      // And only while they can still see the character. A requester whose
      // PC was unlinked and hidden while the request was pending used to keep
      // reading its name, description and image through
      // SheetChangeRequest.entity.
      if (
        !canViewEntity(entity, membership.Role, membership.UserId.toString())
      ) {
        return null;
      }

      return pending;
    } catch (error) {
      toGraphQLError(error);
    }
  },

  mySheetChangeRequestById: async (
    _parent: unknown,
    args: { id: string },
    context: GraphQLContext,
  ) => {
    try {
      requireCurrentUser(context);
      const request = await context.sheetChangeRequestService
        .getRequest(args.id)
        .catch((error: unknown) => {
          // Unknown ids answer like other people's: null, not NOT_FOUND, so
          // the field can't be used to probe which request ids exist.
          if (error instanceof NotFoundError) {
            return null;
          }
          throw error;
        });
      if (!request) {
        return null;
      }
      const membership = await requireCampaignMember(
        context,
        request.CampaignId,
      ).catch((error: unknown) => {
        // Another campaign's request answers like an unknown one.
        if (error instanceof ForbiddenError) {
          return null;
        }
        throw error;
      });
      if (!membership) {
        return null;
      }
      if (request.RequesterUserId !== membership.UserId.toString()) {
        return null;
      }
      // Same rule as mySheetChangeRequest: the request carries the entity,
      // so a requester who can no longer see the character gets nothing.
      const entity = await context.entityService
        .getEntity(request.EntityId)
        .catch((error: unknown) => {
          if (error instanceof NotFoundError) {
            return null;
          }
          throw error;
        });
      if (
        !entity ||
        !canViewEntity(entity, membership.Role, membership.UserId.toString())
      ) {
        return null;
      }

      return request;
    } catch (error) {
      toGraphQLError(error);
    }
  },
};
