import {
  canViewEventVisibility,
  filterEventsByVisibility,
  NotFoundError,
} from "@campaignos/domain";
import type { GraphQLContext } from "../../../../graphql/context";
import { toGraphQLError } from "../../../../graphql/errors";
import { requireCurrentUser } from "../../../auth/graphql/guards";
import { requireCampaignMember } from "../../../campaignMembers/graphql/guards";
import { requireSessionViewer } from "../../../sessions/graphql/guards";

export const Query = {
  event: async (
    _parent: unknown,
    args: { id: string },
    context: GraphQLContext,
  ) => {
    try {
      requireCurrentUser(context);
      const event = await context.eventService.getEvent(args.id);
      const membership = await requireCampaignMember(context, event.CampaignId);

      if (!canViewEventVisibility(event.Visibility, membership.Role)) {
        // NOT_FOUND, not FORBIDDEN, so a hidden event's id can't be
        // confirmed to exist.
        throw new NotFoundError("Event not found.");
      }

      return event;
    } catch (error) {
      toGraphQLError(error);
    }
  },

  events: async (
    _parent: unknown,
    args: { campaignId: string },
    context: GraphQLContext,
  ) => {
    try {
      const membership = await requireCampaignMember(context, args.campaignId);
      // Memoized per campaign — see requestCache.listNotes for why an aliased
      // root list is worth collapsing. eventsBySession below is keyed by a
      // session id rather than a campaign, so it is left on the service.
      // The visibility cut is pushed into the query (so the row cap counts
      // what this reader may see) and the cache is keyed by role so one
      // role's list is never handed to another. The filter below is a second,
      // in-memory application of the same rule, kept as the authority.
      const events = await context.requestCache.listEvents(
        context.eventService,
        args.campaignId,
        membership.Role,
      );

      return filterEventsByVisibility(events, membership.Role);
    } catch (error) {
      toGraphQLError(error);
    }
  },

  eventsBySession: async (
    _parent: unknown,
    args: { sessionId: string },
    context: GraphQLContext,
  ) => {
    try {
      requireCurrentUser(context);
      const session = await context.sessionService.getSession(args.sessionId);
      // Gate on session viewability, not just campaign membership: a
      // non-attendee must not be able to enumerate events tied to a PRIVATE
      // session they cannot view.
      const membership = await requireSessionViewer(context, session);
      // A viewable session still doesn't publish its STORYTELLER events: a
      // Player attending a PUBLIC session can read that session's recap, but
      // the events the Storyteller marked hidden stay hidden here too.
      const events = await context.eventService.listEventsBySession(
        args.sessionId,
        membership.Role,
      );

      return filterEventsByVisibility(events, membership.Role);
    } catch (error) {
      toGraphQLError(error);
    }
  },
};
