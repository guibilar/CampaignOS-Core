import { canViewEventVisibility } from "@campaignos/domain";
import type { Event as CampaignEvent } from "@campaignos/domain";
import type { GraphQLContext } from "../../../../graphql/context";
import { toGraphQLError } from "../../../../graphql/errors";
import { acquireSubscriptionSlot } from "../../../../graphql/subscriptionLimit";
import {
  targetedStream,
  type SubscriptionStream,
} from "../../../../graphql/subscriptionStream";
import { currentCampaignMembership } from "../../../../graphql/subscriptionAuth";
import { requireCampaignMember } from "../../../campaignMembers/graphql/guards";

/**
 * Filters the campaign-scoped `eventWindowForceOpened` channel down to the
 * subscribers actually targeted by `currentUserId`. The pub/sub channel only
 * scopes by campaign (see `graphql/pubsub.ts`), so per-subscriber targeting
 * happens here rather than client-side — otherwise every member's client
 * would pop open a window the Storyteller aimed at one player. Same manual
 * wrapper `entityWindowForceOpened` uses, and for the same reason: no
 * `withFilter`-style helper exists in this codebase's dependencies
 * (`graphql-yoga`/`graphql` only).
 */
function eventWindowForceOpenedSource(
  context: GraphQLContext,
  campaignId: string,
  currentUserId: string,
): SubscriptionStream<CampaignEvent> {
  // A hand-written iterator rather than an `async function*`: a generator
  // parked waiting for a payload addressed to this user cannot be returned,
  // so a reader that left kept its listener until the next push aimed at
  // them — for a Storyteller, whom "all players" never targets, that was
  // never. See graphql/subscriptionStream.ts.
  return targetedStream(
    context.pubSub.subscribe("eventWindowForceOpened", campaignId),
    currentUserId,
    (payload) => payload.event,
  );
}

export const Subscription = {
  eventWindowForceOpened: {
    subscribe: async (
      _parent: unknown,
      args: { campaignId: string },
      context: GraphQLContext,
    ) => {
      try {
        // Any campaign member may subscribe — who actually receives a given
        // event is the Storyteller's `target`, enforced by the per-subscriber
        // filter in `eventWindowForceOpenedSource` above, not by this guard.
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
        eventWindowForceOpenedSource(context, args.campaignId, currentUserId),
      );
    },
    // Membership is re-checked per event because the guard in subscribe()
    // only ran when the connection opened, and a subscription's context is a
    // connect-time snapshot: someone removed or banned since then must stop
    // receiving.
    //
    // The visibility check on top of it is the one place this channel differs
    // from entityWindowForceOpened, which asserts the opposite (see its
    // Subscription.test.ts, where a PRIVATE entity reaching a Player is the
    // expected result). There is NO bypass here. By construction the mutation
    // persisted PUBLIC before publishing, so this should never actually
    // filter anything — it is an assertion rather than the mechanism, and it
    // is what a refactor that broke the publish-then-push ordering would trip
    // over. Be clear about its limit: it cannot catch a re-hide that happens
    // after the publish (that would need a per-subscriber re-fetch we are
    // deliberately not paying for), it catches a payload that was never
    // public in the first place.
    resolve: async (
      event: CampaignEvent,
      _args: unknown,
      context: GraphQLContext,
    ): Promise<CampaignEvent | null> => {
      const membership = await currentCampaignMembership(
        context,
        event.CampaignId,
      );

      if (!membership) {
        return null;
      }

      return canViewEventVisibility(event.Visibility, membership.Role)
        ? event
        : null;
    },
  },
};
