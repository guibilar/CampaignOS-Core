import type { GraphQLContext } from "../../../../graphql/context";
import { toGraphQLError } from "../../../../graphql/errors";
import { acquireSubscriptionSlot } from "../../../../graphql/subscriptionLimit";
import {
  targetedStream,
  type SubscriptionStream,
} from "../../../../graphql/subscriptionStream";
import { currentCampaignMembership } from "../../../../graphql/subscriptionAuth";
import { requireCampaignMember } from "../../../campaignMembers/graphql/guards";
import type { SharedImagePayload } from "../../../../graphql/pubsub";

/**
 * Filters the campaign-scoped `imageWindowForceOpened` channel down to the
 * subscribers actually targeted. The pub/sub channel only scopes by campaign,
 * so per-subscriber targeting happens here rather than client-side —
 * otherwise an image the Storyteller aimed at one player would appear on
 * every member's desktop. Same manual wrapper the two other force-open
 * channels use, and for the same reason: no `withFilter`-style helper exists
 * in this codebase's dependencies.
 */
function imageWindowForceOpenedSource(
  context: GraphQLContext,
  campaignId: string,
  currentUserId: string,
): SubscriptionStream<SharedImagePayload> {
  // A hand-written iterator rather than an `async function*`: a generator
  // parked waiting for a payload addressed to this user cannot be returned,
  // so a reader that left kept its listener until the next push aimed at
  // them — for a Storyteller, whom "all players" never targets, that was
  // never. See graphql/subscriptionStream.ts.
  return targetedStream(
    context.pubSub.subscribe("imageWindowForceOpened", campaignId),
    currentUserId,
    (payload) => payload,
  );
}

export const Subscription = {
  imageWindowForceOpened: {
    subscribe: async (
      _parent: unknown,
      args: { campaignId: string },
      context: GraphQLContext,
    ) => {
      try {
        // Any campaign member may subscribe — who actually receives a given
        // image is the Storyteller's `target`, enforced by the per-subscriber
        // filter above, not by this guard.
        await requireCampaignMember(context, args.campaignId);
      } catch (error) {
        toGraphQLError(error);
      }

      // requireCampaignMember succeeding guarantees context.currentUser is
      // set (it calls requireCurrentUser internally).
      const currentUserId = context.currentUser!.Id.toString();

      // Bound concurrent open streams per user (see subscriptionLimit.ts).
      // Wrap the outermost iterable — the targetUserIds filter stream — so
      // the slot is released when yoga tears it down on disconnect.
      return acquireSubscriptionSlot(
        context,
        currentUserId,
        imageWindowForceOpenedSource(context, args.campaignId, currentUserId),
      );
    },
    // Membership is re-checked per event because the guard in subscribe()
    // only ran when the connection opened, and a subscription's context is a
    // connect-time snapshot: someone removed or banned since then must stop
    // receiving.
    //
    // There is no second, visibility-shaped check here the way the event
    // channel has one, because there is no record to check. The payload is a
    // grant over a file plus a caption; membership is the whole of who may
    // hold it — and the serving route re-checks that membership again anyway,
    // so a token delivered a moment before a removal still stops working.
    resolve: async (
      payload: SharedImagePayload,
      _args: unknown,
      context: GraphQLContext,
    ) => {
      const membership = await currentCampaignMembership(
        context,
        payload.campaignId,
      );

      return membership ? payload.image : null;
    },
  },
};
