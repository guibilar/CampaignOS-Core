import type { GraphQLContext } from "../../../../graphql/context";
import type { ForceSyncViewportPayload } from "../../../../graphql/pubsub";
import { toGraphQLError } from "../../../../graphql/errors";
import { acquireSubscriptionSlot } from "../../../../graphql/subscriptionLimit";
import {
  targetedStream,
  type SubscriptionStream,
} from "../../../../graphql/subscriptionStream";
import { currentCampaignMembership } from "../../../../graphql/subscriptionAuth";
import { requireCampaignMember } from "../../../campaignMembers/graphql/guards";

/**
 * `forceSyncViewport` (KAN-129) is published on a channel scoped only to
 * `campaignId` (per KAN-127's `[scopeId, payload]` pub/sub shape) — so every
 * subscribed client in the campaign receives every payload published on it,
 * regardless of who it's actually addressed to. This is the
 * per-subscriber filter that narrows that down: it re-wraps the campaign-
 * scoped source and only yields a payload whose `targetUserIds` (resolved by
 * the mutation resolver, see `Mutation.ts`) includes this specific
 * subscriber's userId. graphql-yoga/graphql-subscriptions ship no
 * `withFilter` helper (checked before writing this), hence `targetedStream`.
 */
function forceSyncViewportSource(
  context: GraphQLContext,
  campaignId: string,
  subscriberUserId: string,
): SubscriptionStream<ForceSyncViewportPayload> {
  // A hand-written iterator rather than an `async function*`: a generator
  // parked waiting for a payload addressed to this user cannot be returned,
  // so a reader that left kept its listener until the next push aimed at
  // them — for a Storyteller, whom "all players" never targets, that was
  // never. See graphql/subscriptionStream.ts.
  return targetedStream(
    context.pubSub.subscribe("forceSyncViewport", campaignId),
    subscriberUserId,
    (payload) => payload,
  );
}

export const Subscription = {
  forceSyncViewport: {
    subscribe: async (
      _parent: unknown,
      args: { campaignId: string },
      context: GraphQLContext,
    ) => {
      try {
        // Any campaign member may subscribe — BROADCAST_TO_PLAYERS only
        // gates who can *trigger* the mutation, not who can listen. A
        // subscriber who's never actually targeted simply never receives
        // anything, filtered out above.
        const membership = await requireCampaignMember(
          context,
          args.campaignId,
        );

        // Bound concurrent open streams per user (see subscriptionLimit.ts).
        // Wrap the outermost iterable — the targetUserIds filter stream —
        // so the slot is released when yoga tears it down on disconnect.
        return acquireSubscriptionSlot(
          context,
          membership.UserId.toString(),
          forceSyncViewportSource(
            context,
            args.campaignId,
            membership.UserId.toString(),
          ),
        );
      } catch (error) {
        toGraphQLError(error);
      }
    },
    // targetUserIds filtering happens in the source stream above; this
    // is the separate question of whether the subscriber is still entitled
    // to anything from this campaign at all. The guard in subscribe() ran
    // once at connect time and cannot see a later removal or ban.
    resolve: async (
      payload: ForceSyncViewportPayload,
      _args: unknown,
      context: GraphQLContext,
    ) => {
      const membership = await currentCampaignMembership(
        context,
        payload.campaignId,
      );

      if (!membership) {
        return null;
      }

      return {
        campaignId: payload.campaignId,
        mapId: payload.mapId,
        center: payload.center,
        zoom: payload.zoom,
        broadcasterId: payload.broadcasterId,
      };
    },
  },
};
