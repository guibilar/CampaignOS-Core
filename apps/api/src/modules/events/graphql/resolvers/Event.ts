import {
  filterEntitiesByAccess,
  ForbiddenError,
  isStorytellerTier,
  NotFoundError,
} from "@campaignos/domain";
import type { Event as DomainEvent, Session } from "@campaignos/domain";
import type { GraphQLContext } from "../../../../graphql/context";
import { requireCampaignMember } from "../../../campaignMembers/graphql/guards";
import { requireSessionViewer } from "../../../sessions/graphql/guards";

// The linked session can be reached through any query that yields an event, so
// its viewability is re-checked here: a non-attendee must never see a PRIVATE
// session's summary/status/attendees via an event. Both `session` and
// `sessionId` route through this so a hidden link leaks neither the object nor
// its raw id. Dropped to null when the viewer cannot see it, mirroring the
// Note.parent null-drop.
async function viewableSession(
  sessionId: string | null,
  context: GraphQLContext,
): Promise<Session | null> {
  if (!sessionId) {
    return null;
  }

  const session = await context.requestCache.findSession(
    context.sessionService,
    sessionId,
  );

  if (!session) {
    return null;
  }

  try {
    await requireSessionViewer(context, session);
  } catch (error) {
    if (error instanceof ForbiddenError || error instanceof NotFoundError) {
      return null;
    }
    throw error;
  }

  return session;
}

export const Event = {
  id: (event: DomainEvent) => event.Id.toString(),
  campaignId: (event: DomainEvent) => event.CampaignId,
  // Null when the linked session isn't viewable, so the id doesn't leak that a
  // hidden session is linked to this event.
  sessionId: async (
    event: DomainEvent,
    _args: unknown,
    context: GraphQLContext,
  ) =>
    (await viewableSession(event.SessionId, context)) ? event.SessionId : null,
  session: (event: DomainEvent, _args: unknown, context: GraphQLContext) =>
    viewableSession(event.SessionId, context),
  title: (event: DomainEvent) => event.Title,
  description: (event: DomainEvent) => event.Description,
  occurredAt: (event: DomainEvent) => event.OccurredAt,
  visibility: (event: DomainEvent) => event.Visibility,
  // Below Storyteller tier the stored value would be an oracle: it is
  // renumbered 1..n across every event in the campaign, so a Player seeing
  // 1, 2, 5 would know two hidden events sit between the second and third.
  // They get the event's rank among the events they can read instead, which
  // orders identically and gives nothing away.
  sortOrder: async (
    event: DomainEvent,
    _args: unknown,
    context: GraphQLContext,
  ) => {
    const membership = await requireCampaignMember(context, event.CampaignId);

    if (isStorytellerTier(membership.Role)) {
      return event.SortOrder;
    }

    const ranks = await context.requestCache.visibleEventRanks(
      context.eventService,
      event.CampaignId,
      membership.Role,
    );

    // An event the viewer was handed but that is missing from their list
    // (it changed visibility mid-request) still needs an Int: place it last.
    return ranks.get(event.Id.toString()) ?? ranks.size + 1;
  },
  image: (event: DomainEvent) => event.Image,
  participants: async (
    event: DomainEvent,
    _args: unknown,
    context: GraphQLContext,
  ) => {
    const [participants, membership] = await Promise.all([
      context.requestCache.listEventParticipants(
        context.eventService,
        event.Id.toString(),
      ),
      requireCampaignMember(context, event.CampaignId),
    ]);

    return filterEntitiesByAccess(
      participants,
      membership.Role,
      membership.UserId.toString(),
    );
  },
  createdAt: (event: DomainEvent) => event.CreatedAt.toISOString(),
  updatedAt: (event: DomainEvent) => event.UpdatedAt.toISOString(),
};
