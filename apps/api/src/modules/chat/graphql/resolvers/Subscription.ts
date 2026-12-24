import { canViewChatMessage } from "@campaignos/domain";
import type { ChatMessage } from "@campaignos/domain";
import type { GraphQLContext } from "../../../../graphql/context";
import type {
  ChatMessageChangedPayload,
  ChatMessagePostedPayload,
} from "../../../../graphql/pubsub";
import { toGraphQLError } from "../../../../graphql/errors";
import { acquireSubscriptionSlot } from "../../../../graphql/subscriptionLimit";
import { currentCampaignMembership } from "../../../../graphql/subscriptionAuth";
import { requireCampaignMember } from "../../../campaignMembers/graphql/guards";

/**
 * Opens one of the two chat streams for a campaign.
 *
 * Shared because the entry conditions are identical — membership now, a
 * subscription slot, delivery scoped to the campaign — and because letting them
 * drift apart is how one channel ends up with a check the other lost.
 */
async function subscribeToCampaignChat(
  channel: "campaignChatMessage" | "campaignChatMessageChanged",
  campaignId: string,
  context: GraphQLContext,
) {
  try {
    await requireCampaignMember(context, campaignId);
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
    context.pubSub.subscribe(channel, campaignId),
  );
}

/**
 * Re-derives, per event and per subscriber, whether this message may be
 * delivered — see the long note on `campaignChatMessage.resolve` below for
 * why this cannot be decided at publish time.
 *
 * One function for both channels, because the rule is one rule. A revision
 * event carries the message's own visibility and recipients (a delete is a
 * tombstone, not a hole), so "who may hear that this was edited or retracted"
 * is exactly "who could read it", with no second policy to keep in step.
 */
async function resolveVisibleChatMessage(
  message: ChatMessage,
  context: GraphQLContext,
): Promise<ChatMessage | null> {
  const membership = await currentCampaignMembership(
    context,
    message.CampaignId,
  );

  if (!membership) {
    return null;
  }

  return canViewChatMessage(
    message,
    membership.UserId.toString(),
    membership.Role,
  )
    ? message
    : null;
}

export const Subscription = {
  campaignChatMessage: {
    subscribe: async (
      _parent: unknown,
      args: { campaignId: string },
      context: GraphQLContext,
    ) =>
      subscribeToCampaignChat("campaignChatMessage", args.campaignId, context),
    /**
     * The guard in `subscribe` above ran exactly once, against a context
     * snapshot taken when the SSE connection opened. Chat streams stay open
     * for a whole session, so that snapshot goes stale in the way that
     * matters most here: a player removed, demoted or banned mid-session
     * would otherwise keep reading the table's conversation until they
     * happened to disconnect. Re-derived per event, per subscriber.
     *
     * The same call re-derives the message's own visibility, which is the
     * third and last place `canViewChatMessage` is applied (the other two are
     * in Query.ts). Doing it here rather than at publish time is what lets one
     * channel carry every level: the payload has no recipient list, and the
     * receiver decides — so a Storyteller message and a whisper travel the
     * same wire and are dropped per subscriber.
     *
     * Returns null (dropping the event for this subscriber) rather than
     * erroring, so one revoked member never tears down anyone else's stream —
     * the same defensive-null contract `campaignDiceRolled` uses, and the one
     * the client's accumulator already expects.
     */
    resolve: async (
      payload: ChatMessagePostedPayload,
      _args: unknown,
      context: GraphQLContext,
    ): Promise<ChatMessage | null> =>
      resolveVisibleChatMessage(payload.chatMessage, context),
  },

  /**
   * Corrections and retractions of messages already delivered.
   *
   * A second channel rather than a second event kind on the one above, because
   * a subscriber does something structurally different with it: that one is an
   * append, this one replaces a row the client already holds, keyed by id.
   *
   * The per-subscriber filter matters more here than anywhere else in the
   * module. An unfiltered retraction event names a message id and a campaign to
   * everyone watching — including the people the message was hidden from — and
   * that is enough to learn that a whisper existed, roughly when, and (by
   * correlating with who was online) between whom. Routed through the same
   * `canViewChatMessage` as the message itself, on the tombstone's own
   * preserved visibility and recipients, so the event reaches exactly the
   * people the message did.
   */
  campaignChatMessageChanged: {
    subscribe: async (
      _parent: unknown,
      args: { campaignId: string },
      context: GraphQLContext,
    ) =>
      subscribeToCampaignChat(
        "campaignChatMessageChanged",
        args.campaignId,
        context,
      ),
    resolve: async (
      payload: ChatMessageChangedPayload,
      _args: unknown,
      context: GraphQLContext,
    ): Promise<ChatMessage | null> =>
      resolveVisibleChatMessage(payload.chatMessage, context),
  },
};
