import {
  EventVisibility,
  ForbiddenError,
  ValidationError,
} from "@campaignos/domain";
import type { GraphQLContext } from "../../../../graphql/context";
import { toGraphQLError } from "../../../../graphql/errors";
import { requireWithinUploadRateLimit } from "../../../../graphql/rateLimitGuard";
import { requireCurrentUser } from "../../../auth/graphql/guards";
import { requireEventWriter } from "../guards";
import {
  requireCampaignBroadcaster,
  requireCampaignWriter,
  requirePlayableCampaign,
} from "../../../campaignMembers/graphql/guards";
import { resolveEventBroadcastTargets } from "../../application/EventBroadcastTargetResolver";
import type { EventBroadcastTarget } from "../../application/EventBroadcastTargetResolver";

function normalizeOptionalOccurredAt(
  value: string | null | undefined,
): string | undefined {
  if (value === undefined) {
    return undefined;
  }

  if (value === null) {
    throw new ValidationError("occurredAt cannot be null.");
  }

  return value;
}

// Same rule as occurredAt above, and for the same reason: `visibility` has no
// "unset" state in the domain, so an explicit null is a caller mistake rather
// than a no-op. Failing loudly matters more here than it does for a title — a
// client that believed it had changed an event's audience and silently did not
// is precisely the bug this field exists to prevent.
function normalizeOptionalVisibility(
  value: EventVisibility | null | undefined,
): EventVisibility | undefined {
  if (value === undefined) {
    return undefined;
  }

  if (value === null) {
    throw new ValidationError("visibility cannot be null.");
  }

  return value;
}

export interface CreateEventInput {
  campaignId: string;
  sessionId?: string | null;
  title: string;
  description?: string | null;
  occurredAt: string;
  visibility?: EventVisibility | null;
}

export interface UpdateEventInput {
  id: string;
  sessionId?: string | null;
  title?: string;
  description?: string | null;
  occurredAt?: string | null;
  visibility?: EventVisibility | null;
}

export interface ForceOpenEventWindowInput {
  campaignId: string;
  eventId: string;
  target: EventBroadcastTarget;
}

export const Mutation = {
  createEvent: async (
    _parent: unknown,
    args: { input: CreateEventInput },
    context: GraphQLContext,
  ) => {
    try {
      await requireCampaignWriter(context, args.input.campaignId);
      return await context.eventService.createEvent({
        campaignId: args.input.campaignId,
        sessionId: args.input.sessionId,
        title: args.input.title,
        description: args.input.description,
        occurredAt: args.input.occurredAt,
        visibility: normalizeOptionalVisibility(args.input.visibility),
      });
    } catch (error) {
      toGraphQLError(error);
    }
  },

  updateEvent: async (
    _parent: unknown,
    args: { input: UpdateEventInput },
    context: GraphQLContext,
  ) => {
    try {
      await requireEventWriter(context, args.input.id);
      return await context.eventService.updateEvent({
        id: args.input.id,
        sessionId: args.input.sessionId,
        title: args.input.title,
        description: args.input.description,
        occurredAt: normalizeOptionalOccurredAt(args.input.occurredAt),
        visibility: normalizeOptionalVisibility(args.input.visibility),
      });
    } catch (error) {
      toGraphQLError(error);
    }
  },

  // The event twin of forceOpenEntityWindow, and the differences are the
  // whole design. The entity version publishes the resolved entity and
  // deliberately bypasses the visibility filter, because EntityWindow renders
  // from a prop. EventWindow takes only an eventId and re-fetches through
  // Query.event, which correctly throws FORBIDDEN for a Player on a
  // STORYTELLER event — so a bypass would push a window that reads "you can
  // no longer view this event". Publish-then-push instead: make the reveal
  // real, then broadcast.
  forceOpenEventWindow: async (
    _parent: unknown,
    args: { input: ForceOpenEventWindowInput },
    context: GraphQLContext,
  ) => {
    try {
      const { campaignId, eventId, target } = args.input;

      // Two guards, not one. This both broadcasts (BROADCAST_TO_PLAYERS) and
      // persists a visibility change (EDIT_ENTITY, what updateEvent itself
      // gates on). The two permissions are held by identical role sets today,
      // so naming both is not a behaviour change — it means the write half is
      // gated on its own permission rather than on that coincidence holding.
      await requireCampaignBroadcaster(context, campaignId);
      await requireCampaignWriter(context, campaignId);
      // A scenario workspace has no players. For forceOpenEntityWindow the
      // absence of this guard is harmless — the broadcast resolves to nobody
      // and nothing is written. Here it would permanently reveal a
      // Storyteller-only event to an audience of no one. Same guard
      // forceSyncViewport uses, for the same reason.
      await requirePlayableCampaign(context, campaignId);

      let event = await context.eventService.getEvent(eventId);

      if (event.CampaignId !== campaignId) {
        throw new ForbiddenError(
          "Event does not belong to the given campaign.",
        );
      }

      // Resolved before the flip on purpose: if the roster read throws, we
      // must not already have made a secret event public with nobody
      // notified.
      const members =
        await context.campaignMemberService.listMembers(campaignId);
      const targetUserIds = resolveEventBroadcastTargets(members, target);

      // The reveal, awaited, so the row is committed before the publish below
      // can possibly race a subscriber's own Query.event request. Conditional
      // so pushing an already-PUBLIC event writes nothing and doesn't churn
      // updatedAt — the same call moveEvent makes for a move that changes
      // nothing.
      if (event.Visibility === EventVisibility.STORYTELLER) {
        event = await context.eventService.updateEvent({
          id: eventId,
          visibility: EventVisibility.PUBLIC,
        });
      }

      context.pubSub.publish("eventWindowForceOpened", campaignId, {
        event,
        targetUserIds,
      });

      return event;
    } catch (error) {
      toGraphQLError(error);
    }
  },

  // Writer-gated like every other event mutation. Worth noting why that is
  // also sufficient for visibility: requireCampaignWriter is EDIT_ENTITY,
  // i.e. Owner/Storyteller/Co-Storyteller, and canViewEventVisibility grants
  // those three roles every event in the campaign. So a caller allowed to
  // move an event can, by construction, already see the whole ordering —
  // there is no role that writes order while seeing only a subset, and
  // therefore no way to probe for hidden events by moving things around.
  moveEvent: async (
    _parent: unknown,
    args: { eventId: string; afterEventId?: string | null },
    context: GraphQLContext,
  ) => {
    try {
      await requireEventWriter(context, args.eventId);
      return await context.eventService.moveEvent({
        eventId: args.eventId,
        afterEventId: args.afterEventId,
      });
    } catch (error) {
      toGraphQLError(error);
    }
  },

  // Step for step the shape uploadEntityImage uses, including the rate limit:
  // requireWithinUploadRateLimit is one shared bucket across every upload
  // mutation precisely so a caller cannot dodge it by rotating between them.
  uploadEventImage: async (
    _parent: unknown,
    args: { eventId: string; file: File },
    context: GraphQLContext,
  ) => {
    try {
      const currentUser = requireCurrentUser(context);
      const event = await context.eventService.getEvent(args.eventId);
      await requireCampaignWriter(context, event.CampaignId);
      await requireWithinUploadRateLimit(context, currentUser.Id.toString());
      // Saved under the event's own id: that first path segment is what
      // uploadsStaticHandler's resolveUploadOwner resolves back to a campaign
      // in order to authorize serving the file.
      return await context.imageStorage.saveAndCommit(
        args.eventId,
        args.file,
        (path) => context.eventService.setEventImage(args.eventId, path),
      );
    } catch (error) {
      toGraphQLError(error);
    }
  },

  removeEventImage: async (
    _parent: unknown,
    args: { eventId: string },
    context: GraphQLContext,
  ) => {
    try {
      await requireEventWriter(context, args.eventId);

      return await context.eventService.removeEventImage(args.eventId);
    } catch (error) {
      toGraphQLError(error);
    }
  },

  deleteEvent: async (
    _parent: unknown,
    args: { id: string },
    context: GraphQLContext,
  ) => {
    try {
      await requireEventWriter(context, args.id);
      await context.eventService.deleteEvent(args.id);
      return true;
    } catch (error) {
      toGraphQLError(error);
    }
  },

  attachParticipant: async (
    _parent: unknown,
    args: { eventId: string; entityId: string; role?: string | null },
    context: GraphQLContext,
  ) => {
    try {
      await requireEventWriter(context, args.eventId);
      return await context.eventService.attachParticipant(
        args.eventId,
        args.entityId,
        args.role,
      );
    } catch (error) {
      toGraphQLError(error);
    }
  },

  detachParticipant: async (
    _parent: unknown,
    args: { eventId: string; entityId: string },
    context: GraphQLContext,
  ) => {
    try {
      await requireEventWriter(context, args.eventId);
      return await context.eventService.detachParticipant(
        args.eventId,
        args.entityId,
      );
    } catch (error) {
      toGraphQLError(error);
    }
  },
};
