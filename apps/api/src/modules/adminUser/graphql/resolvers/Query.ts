import type { GraphQLContext } from "../../../../graphql/context";
import { toGraphQLError } from "../../../../graphql/errors";
import { parseRequiredDate } from "../../../../graphql/dateInput";
import { requireSysAdmin } from "../../../auth/graphql/guards";

const DEFAULT_PAGE_SIZE = 30;
// Upper bound on a single page so a client-supplied limit can't materialize an
// unbounded result set (DoS backstop). SysAdmin-gated, so lower risk, but
// clamped for consistency with the other list finders.
const MAX_PAGE_SIZE = 100;

function clampLimit(limit: number | null | undefined): number {
  return Math.min(Math.max(limit ?? DEFAULT_PAGE_SIZE, 1), MAX_PAGE_SIZE);
}

export const Query = {
  adminUsers: async (
    _parent: unknown,
    args: {
      before?: string | null;
      beforeId?: string | null;
      limit?: number | null;
    },
    context: GraphQLContext,
  ) => {
    try {
      requireSysAdmin(context);
      const limit = clampLimit(args.limit);
      const before = args.before
        ? parseRequiredDate(args.before, "before")
        : null;

      return await context.adminUserService.listUsers(
        before,
        limit,
        before ? (args.beforeId ?? null) : null,
      );
    } catch (error) {
      toGraphQLError(error);
    }
  },

  adminAuditLog: async (
    _parent: unknown,
    args: {
      before?: string | null;
      beforeId?: string | null;
      limit?: number | null;
    },
    context: GraphQLContext,
  ) => {
    try {
      requireSysAdmin(context);
      const limit = clampLimit(args.limit);
      const before = args.before
        ? parseRequiredDate(args.before, "before")
        : null;

      return await context.adminUserService.listAuditLog(
        before,
        limit,
        before ? (args.beforeId ?? null) : null,
      );
    } catch (error) {
      toGraphQLError(error);
    }
  },

  adminOwnedCampaigns: async (
    _parent: unknown,
    args: { userId: string },
    context: GraphQLContext,
  ) => {
    try {
      requireSysAdmin(context);
      return await context.adminCampaignOwnershipService.listOwnedCampaigns(
        args.userId,
      );
    } catch (error) {
      toGraphQLError(error);
    }
  },
};
