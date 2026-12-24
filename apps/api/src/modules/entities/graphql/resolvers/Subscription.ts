import type { Entity } from "@campaignos/domain";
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
 * Filters the campaign-scoped `entityWindowForceOpened` channel down to
 * events actually targeted at `currentUserId`. The pub/sub channel itself
 * only scopes by campaign (see `graphql/pubsub.ts`), so per-subscriber
 * targeting has to happen here — broadcasting campaign-wide and filtering
 * client-side would leak entity data (including PRIVATE/STORYTELLER ones,
 * per KAN-132's intentional visibility bypass) to every campaign member,
 * not just the Storyteller's chosen targets. No `withFilter`-style helper
 * exists in this codebase's dependencies (`graphql-yoga`/`graphql` only —
 * no `graphql-subscriptions`), hence the wrapper below rather than
 * pulling in a new dependency for it (`targetedStream`, below).
 */
function entityWindowForceOpenedSource(
  context: GraphQLContext,
  campaignId: string,
  currentUserId: string,
): SubscriptionStream<Entity> {
  // A hand-written iterator rather than an `async function*`: a generator
  // parked waiting for a payload addressed to this user cannot be returned,
  // so a reader that left kept its listener until the next push aimed at
  // them — for a Storyteller, whom "all players" never targets, that was
  // never. See graphql/subscriptionStream.ts.
  return targetedStream(
    context.pubSub.subscribe("entityWindowForceOpened", campaignId),
    currentUserId,
    (payload) => payload.entity,
  );
}

export const Subscription = {
  entityWindowForceOpened: {
    subscribe: async (
      _parent: unknown,
      args: { campaignId: string },
      context: GraphQLContext,
    ) => {
      try {
        // Any campaign member may subscribe — the Storyteller decides who
        // actually receives a given event via `target`, enforced by the
        // per-subscriber filter in `entityWindowForceOpenedSource` above,
        // not by this guard.
        await requireCampaignMember(context, args.campaignId);
      } catch (error) {
        toGraphQLError(error);
      }

      // requireCampaignMember succeeding guarantees context.currentUser is
      // set (it calls requireCurrentUser internally).
      const currentUserId = context.currentUser!.Id.toString();

      // Bound concurrent open streams per user (see subscriptionLimit.ts).
      // Wrap the outermost iterable — the targetUserIds filter stream —
      // so the slot is released when yoga tears it down on disconnect.
      return acquireSubscriptionSlot(
        context,
        currentUserId,
        entityWindowForceOpenedSource(context, args.campaignId, currentUserId),
      );
    },
    // Re-checked per event because the guard in subscribe() only ran when
    // the connection opened. This channel carries entity data that
    // deliberately bypasses the visibility filter (see the mutation
    // resolver), so continuing to deliver it to someone who has since been
    // removed from the campaign or banned is the worst version of the
    // stale-authorization problem in this codebase.
    //
    // The campaign is read off the entity rather than the payload: the
    // source stream yields the Entity itself, and Entity.CampaignId is
    // the same campaign the event was published under.
    resolve: async (
      entity: Entity,
      _args: unknown,
      context: GraphQLContext,
    ): Promise<Entity | null> => {
      const membership = await currentCampaignMembership(
        context,
        entity.CampaignId,
      );

      return membership ? entity : null;
    },
  },
};
