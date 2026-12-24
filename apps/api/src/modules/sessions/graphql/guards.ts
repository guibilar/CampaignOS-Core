import {
  CampaignMember,
  canViewSession,
  NotFoundError,
  Session,
} from "@campaignos/domain";
import type { GraphQLContext } from "../../../graphql/context";
import { requireCurrentUser } from "../../auth/graphql/guards";
import {
  requireCampaignMember,
  requireCampaignWriter,
} from "../../campaignMembers/graphql/guards";

export async function requireSessionViewer(
  context: GraphQLContext,
  session: Session,
): Promise<CampaignMember> {
  const membership = await requireCampaignMember(context, session.CampaignId);
  const attendeeIds = await context.requestCache.listSessionAttendeeUserIds(
    context.sessionService,
    session.Id.toString(),
  );

  if (
    !canViewSession(session, membership.UserId, membership.Role, attendeeIds)
  ) {
    // NOT_FOUND, not FORBIDDEN: the same answer a missing id gets, so a
    // member holding a private session's id can't confirm it exists.
    throw new NotFoundError("Session not found.");
  }

  return membership;
}

export async function filterViewableSessions(
  context: GraphQLContext,
  membership: CampaignMember,
  sessions: Session[],
): Promise<Session[]> {
  const visibility = await Promise.all(
    sessions.map(async (session) => {
      const attendeeIds = await context.requestCache.listSessionAttendeeUserIds(
        context.sessionService,
        session.Id.toString(),
      );

      return canViewSession(
        session,
        membership.UserId,
        membership.Role,
        attendeeIds,
      );
    }),
  );

  return sessions.filter((_session, index) => visibility[index]);
}

/**
 * Gate on *changing* a session addressed by id:
 * Owner/Storyteller/Co-Storyteller (EDIT_ENTITY) of the session's OWN
 * campaign, never one supplied by the caller.
 *
 * The order is fixed: authentication first, so an anonymous caller is told
 * UNAUTHENTICATED before any id is looked up; then the load, which answers
 * NOT_FOUND for a missing id; then the writer check, which answers FORBIDDEN.
 */
export async function requireSessionWriter(
  context: GraphQLContext,
  sessionId: string,
): Promise<{ session: Session; membership: CampaignMember }> {
  requireCurrentUser(context);
  const session = await context.sessionService.getSession(sessionId);
  const membership = await requireCampaignWriter(context, session.CampaignId);
  return { session, membership };
}
