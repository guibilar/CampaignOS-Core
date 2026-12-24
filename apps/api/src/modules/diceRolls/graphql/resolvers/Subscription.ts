import type { DiceRoll } from "@campaignos/domain";
import type { GraphQLContext } from "../../../../graphql/context";
import type { DiceRolledPayload } from "../../../../graphql/pubsub";
import { toGraphQLError } from "../../../../graphql/errors";
import { acquireSubscriptionSlot } from "../../../../graphql/subscriptionLimit";
import { currentCampaignMembership } from "../../../../graphql/subscriptionAuth";
import { requireCampaignMember } from "../../../campaignMembers/graphql/guards";
import { canViewDiceRollForMember } from "../guards";

export const Subscription = {
  campaignDiceRolled: {
    subscribe: async (
      _parent: unknown,
      args: { campaignId: string },
      context: GraphQLContext,
    ) => {
      try {
        await requireCampaignMember(context, args.campaignId);
      } catch (error) {
        toGraphQLError(error);
      }

      // requireCampaignMember succeeding guarantees context.currentUser is set.
      const currentUserId = context.currentUser!.Id.toString();

      // Bound concurrent open streams per user (see subscriptionLimit.ts) so
      // the slot is released when yoga tears the stream down on disconnect.
      return acquireSubscriptionSlot(
        context,
        currentUserId,
        context.pubSub.subscribe("campaignDiceRolled", args.campaignId),
      );
    },
    // Delivery is scoped to campaignId only (see pubsub.ts), so a PRIVATE
    // session's rolls still need per-subscriber filtering here — returning
    // null drops the event for this subscriber without erroring, same
    // defensive-null pattern the client already applies for a filtered-out
    // push (see DiceRollsWindow's accumulate helpers).
    resolve: async (
      payload: DiceRolledPayload,
      _args: unknown,
      context: GraphQLContext,
    ): Promise<DiceRoll | null> => {
      // This channel already re-read membership per event. Routed through
      // the shared helper so it also re-checks the session itself —
      // context.currentUser is the row as it looked when the connection
      // opened, so a ban since then would previously have gone unnoticed.
      const membership = await currentCampaignMembership(
        context,
        payload.diceRoll.CampaignId,
      );

      if (!membership) {
        return null;
      }

      const canView = await canViewDiceRollForMember(
        context,
        membership,
        payload.diceRoll,
      );

      return canView ? payload.diceRoll : null;
    },
  },
};
