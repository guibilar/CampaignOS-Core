import type { SoundscapeChangedPayload } from "../../../../graphql/pubsub";
import type { GraphQLContext } from "../../../../graphql/context";
import { toGraphQLError } from "../../../../graphql/errors";
import { acquireSubscriptionSlot } from "../../../../graphql/subscriptionLimit";
import { currentCampaignMembership } from "../../../../graphql/subscriptionAuth";
import { requireCampaignMember } from "../../../campaignMembers/graphql/guards";
import { toSoundscapeView } from "./publishSoundscape";

export const Subscription = {
  soundscapeChanged: {
    subscribe: async (
      _parent: unknown,
      args: { campaignId: string },
      context: GraphQLContext,
    ) => {
      try {
        // Membership is the whole bar. Unlike mediaSynced there is no
        // per-subscriber target filter, because a persisted mix is campaign
        // state rather than a directed push: everyone at the table, the
        // Storyteller included, hears the same thing.
        const membership = await requireCampaignMember(
          context,
          args.campaignId,
        );

        // Bound concurrent open streams per user (see subscriptionLimit.ts).
        return acquireSubscriptionSlot(
          context,
          membership.UserId.toString(),
          context.pubSub.subscribe("soundscapeChanged", args.campaignId),
        );
      } catch (error) {
        toGraphQLError(error);
      }
    },

    resolve: async (
      payload: SoundscapeChangedPayload,
      _args: unknown,
      context: GraphQLContext,
    ) => {
      // Re-derived per event rather than trusted from the connect-time
      // context: a member removed, demoted or banned mid-session must stop
      // hearing the campaign's mix without needing to be disconnected.
      const membership = await currentCampaignMembership(
        context,
        payload.campaignId,
      );

      if (!membership) {
        return null;
      }

      // No per-role filtering, deliberately. A timer can be hidden from
      // players; a soundscape cannot — they are already listening to it.
      return toSoundscapeView(payload.campaignId, payload.channels);
    },
  },
};
