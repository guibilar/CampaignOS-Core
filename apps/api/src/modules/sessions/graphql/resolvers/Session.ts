import type { Session as DomainSession } from "@campaignos/domain";
import type { GraphQLContext } from "../../../../graphql/context";

export const Session = {
  id: (session: DomainSession) => session.Id.toString(),
  campaignId: (session: DomainSession) => session.CampaignId,
  sessionNumber: (session: DomainSession) => session.SessionNumber,
  date: (session: DomainSession) => session.Date.toISOString(),
  summary: (session: DomainSession) => session.Summary,
  status: (session: DomainSession) => session.Status,
  visibility: (session: DomainSession) => session.Visibility,
  attendees: async (
    session: DomainSession,
    _args: unknown,
    context: GraphQLContext,
  ) => {
    // Both reads batched across the sessions of a list: one attendee read,
    // then one membership read per campaign.
    const userIds = await context.requestCache.listSessionAttendeeUserIds(
      context.sessionService,
      session.Id.toString(),
    );
    const members = await Promise.all(
      userIds.map((userId) =>
        context.requestCache.getMembership(session.CampaignId, userId),
      ),
    );

    return members.filter((member) => member !== null);
  },
  createdAt: (session: DomainSession) => session.CreatedAt.toISOString(),
  updatedAt: (session: DomainSession) => session.UpdatedAt.toISOString(),
};
