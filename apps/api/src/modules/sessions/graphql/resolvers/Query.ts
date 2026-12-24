import type { GraphQLContext } from "../../../../graphql/context";
import { toGraphQLError } from "../../../../graphql/errors";
import { requireCurrentUser } from "../../../auth/graphql/guards";
import { requireCampaignMember } from "../../../campaignMembers/graphql/guards";
import { filterViewableSessions, requireSessionViewer } from "../guards";

export const Query = {
  session: async (
    _parent: unknown,
    args: { id: string },
    context: GraphQLContext,
  ) => {
    try {
      requireCurrentUser(context);
      const session = await context.sessionService.getSession(args.id);
      await requireSessionViewer(context, session);
      return session;
    } catch (error) {
      toGraphQLError(error);
    }
  },

  sessions: async (
    _parent: unknown,
    args: { campaignId: string },
    context: GraphQLContext,
  ) => {
    try {
      const membership = await requireCampaignMember(context, args.campaignId);
      // Memoized per campaign so a document of aliased `sessions` selections
      // is one read rather than one per alias — see requestCache.listNotes for
      // the shape of that attack. Visibility filtering stays out here.
      const sessions = await context.requestCache.listSessions(
        context.sessionService,
        args.campaignId,
        { userId: membership.UserId, role: membership.Role },
      );
      return await filterViewableSessions(context, membership, sessions);
    } catch (error) {
      toGraphQLError(error);
    }
  },
};
