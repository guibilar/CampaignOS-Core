import type { GraphQLContext } from "../../../../graphql/context";
import type { CampaignTimerChangedPayload } from "../../../../graphql/pubsub";
import { toGraphQLError } from "../../../../graphql/errors";
import { acquireSubscriptionSlot } from "../../../../graphql/subscriptionLimit";
import { currentCampaignMembership } from "../../../../graphql/subscriptionAuth";
import { requireCampaignMember } from "../../../campaignMembers/graphql/guards";
import { canViewTimer } from "../guards";

export const Subscription = {
  campaignTimerChanged: {
    subscribe: async (
      _parent: unknown,
      args: { campaignId: string },
      context: GraphQLContext,
    ) => {
      try {
        // Any member may watch — MANAGE_TIMERS gates who can *change* a
        // timer, not who can see one move. Which timers actually reach this
        // subscriber is decided per event in `resolve` below, since it turns
        // on their role rather than on anything the publisher chose.
        const membership = await requireCampaignMember(
          context,
          args.campaignId,
        );

        // Bound concurrent open streams per user (see subscriptionLimit.ts).
        return acquireSubscriptionSlot(
          context,
          membership.UserId.toString(),
          context.pubSub.subscribe("campaignTimerChanged", args.campaignId),
        );
      } catch (error) {
        toGraphQLError(error);
      }
    },

    resolve: async (
      payload: CampaignTimerChangedPayload,
      _args: unknown,
      context: GraphQLContext,
    ) => {
      // Re-derived per event, not taken from the connect-time context: a
      // member removed, demoted or banned mid-stream must stop receiving,
      // and a demotion also narrows which timers they may still see.
      const membership = await currentCampaignMembership(
        context,
        payload.campaignId,
      );

      if (!membership) {
        return null;
      }

      // Whether this subscriber could see the timer before the change.
      const couldSee = canViewTimer(
        { VisibleToPlayers: payload.wasVisibleToPlayers },
        membership.Role,
      );

      // A deletion reaches whoever could see the row, so they drop it.
      // Anyone else never had it, and hearing about it would hand them the id.
      if (!payload.timer) {
        return couldSee
          ? { kind: "DELETED", timerId: payload.timerId, timer: null }
          : null;
      }

      // A timer this subscriber may no longer see reaches them as a deletion
      // rather than as silence: dropping the event would freeze a timer on a
      // player's screen the moment a Storyteller hides one mid-run — still
      // ticking, and now permanently wrong. But only if they could see it:
      // otherwise every touch of a hidden timer arrived as a DELETED event,
      // announcing its id and each time the Storyteller used it.
      if (!canViewTimer(payload.timer, membership.Role)) {
        return couldSee
          ? { kind: "DELETED", timerId: payload.timerId, timer: null }
          : null;
      }

      return {
        kind: "UPDATED",
        timerId: payload.timerId,
        timer: payload.timer,
      };
    },
  },
};
