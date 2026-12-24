import type { ChatMessageVisibility } from "@campaignos/domain";
import type { GraphQLContext } from "../../../../graphql/context";
import { toGraphQLError } from "../../../../graphql/errors";
import { requireWithinRateLimit } from "../../../../graphql/rateLimitGuard";
import {
  CHAT_MESSAGE_RATE_LIMIT,
  CHAT_MESSAGE_RATE_WINDOW_MS,
} from "../../../../config/env";
import { requireCurrentUser } from "../../../auth/graphql/guards";
import {
  requireCampaignMember,
  requirePlayableCampaign,
} from "../../../campaignMembers/graphql/guards";
import { requireCampaignChatSender } from "../guards";

export interface SendChatMessageInput {
  campaignId: string;
  body: string;
  visibility?: ChatMessageVisibility | null;
  recipientUserIds?: string[] | null;
  inCharacter?: boolean | null;
}

export interface EditChatMessageInput {
  messageId: string;
  body: string;
}

/**
 * Rate-limit scopes for revising a message already sent.
 *
 * Shares `sendChatMessage`'s budget constants but not its scope keys: an edit
 * costs the server roughly what a send does — a write plus a push to every
 * connected client — so the same ceiling is the right shape, while a separate
 * key keeps a burst of corrections from spending the budget for actually
 * talking. Edits and deletes share one scope with each other, because a client
 * looping either of them is the same problem.
 */
function reviseRateLimits(context: GraphQLContext, userId: string) {
  return [
    {
      scope: "reviseChatMessage:user",
      value: userId,
      limit: CHAT_MESSAGE_RATE_LIMIT,
      windowMs: CHAT_MESSAGE_RATE_WINDOW_MS,
    },
    {
      scope: "reviseChatMessage:ip",
      value: context.clientIp,
      limit: CHAT_MESSAGE_RATE_LIMIT,
      windowMs: CHAT_MESSAGE_RATE_WINDOW_MS,
    },
  ];
}

/**
 * Runs the campaign guard for an id-addressed chat write.
 *
 * The message is loaded through the service's visibility-checked path first,
 * so one the caller cannot read still answers NOT_FOUND rather than a
 * FORBIDDEN that would confirm it exists. Only then does requireCampaignMember
 * run against the message's own campaign — which is what applies the archived
 * read-only rule (requireCampaignWritable) and a restricted token's campaign
 * list to edits and deletes, as it does to every other campaign write.
 */
async function requireMessageCampaignMember(
  context: GraphQLContext,
  messageId: string,
  userId: string,
): Promise<void> {
  const target = await context.chatMessageService.getReadableMessage(
    messageId,
    userId,
    context.tokenScope?.campaignIds,
  );
  await requireCampaignMember(context, target.CampaignId);
}

export const Mutation = {
  sendChatMessage: async (
    _parent: unknown,
    args: { input: SendChatMessageInput },
    context: GraphQLContext,
  ) => {
    try {
      const currentUser = requireCurrentUser(context);
      await requireCampaignChatSender(context, args.input.campaignId);
      // A scenario workspace is single-owner prep with no players in it, so
      // there is nobody to talk to — same reason dice rolls are refused there.
      await requirePlayableCampaign(context, args.input.campaignId);

      // Ordered after the authorization guards, matching rollDice and the
      // invite mutations: an outsider must not be able to spend a member's
      // budget by posting into a campaign he has no part in.
      await requireWithinRateLimit(context, [
        {
          scope: "sendChatMessage:user",
          value: currentUser.Id.toString(),
          limit: CHAT_MESSAGE_RATE_LIMIT,
          windowMs: CHAT_MESSAGE_RATE_WINDOW_MS,
        },
        {
          scope: "sendChatMessage:ip",
          value: context.clientIp,
          limit: CHAT_MESSAGE_RATE_LIMIT,
          windowMs: CHAT_MESSAGE_RATE_WINDOW_MS,
        },
      ]);

      // Which level a member may post at is the service's call
      // (canAuthorChatMessageVisibility), not this resolver's — the guard
      // above only answers whether they may post at all.
      const message = await context.chatMessageService.sendMessage({
        campaignId: args.input.campaignId,
        authorUserId: currentUser.Id.toString(),
        body: args.input.body,
        visibility: args.input.visibility ?? undefined,
        recipientUserIds: args.input.recipientUserIds ?? undefined,
        inCharacter: args.input.inCharacter ?? undefined,
      });

      // Published after the write commits, so a subscriber who reacts by
      // querying can never be told about a message the database does not yet
      // have.
      context.pubSub.publish("campaignChatMessage", message.CampaignId, {
        chatMessage: message,
      });

      return message;
    } catch (error) {
      toGraphQLError(error);
    }
  },

  editChatMessage: async (
    _parent: unknown,
    args: { input: EditChatMessageInput },
    context: GraphQLContext,
  ) => {
    try {
      const currentUser = requireCurrentUser(context);

      // The campaign is not an argument, it is a property of the message being
      // edited. Membership and authorship are re-derived inside the service
      // against the message it loads; the campaign guard below runs against
      // that same message's campaign, never one the caller named.
      await requireWithinRateLimit(
        context,
        reviseRateLimits(context, currentUser.Id.toString()),
      );
      await requireMessageCampaignMember(
        context,
        args.input.messageId,
        currentUser.Id.toString(),
      );

      const message = await context.chatMessageService.editMessage({
        messageId: args.input.messageId,
        editorUserId: currentUser.Id.toString(),
        body: args.input.body,
        allowedCampaignIds: context.tokenScope?.campaignIds,
      });

      context.pubSub.publish("campaignChatMessageChanged", message.CampaignId, {
        chatMessage: message,
      });

      return message;
    } catch (error) {
      toGraphQLError(error);
    }
  },

  deleteChatMessage: async (
    _parent: unknown,
    args: { messageId: string },
    context: GraphQLContext,
  ) => {
    try {
      const currentUser = requireCurrentUser(context);

      await requireWithinRateLimit(
        context,
        reviseRateLimits(context, currentUser.Id.toString()),
      );
      await requireMessageCampaignMember(
        context,
        args.messageId,
        currentUser.Id.toString(),
      );

      const message = await context.chatMessageService.deleteMessage({
        messageId: args.messageId,
        actorUserId: currentUser.Id.toString(),
        allowedCampaignIds: context.tokenScope?.campaignIds,
      });

      // Published unconditionally, including for the already-deleted case the
      // service short-circuits: a client whose first delete event was dropped
      // (a stream that reconnected in between) gets another chance to
      // converge, and the reconcile is idempotent by id.
      context.pubSub.publish("campaignChatMessageChanged", message.CampaignId, {
        chatMessage: message,
      });

      return message;
    } catch (error) {
      toGraphQLError(error);
    }
  },

  markChatRead: async (
    _parent: unknown,
    args: { campaignId: string; cursor: string },
    context: GraphQLContext,
  ) => {
    try {
      // Membership, not SEND_CHAT_MESSAGE: an OBSERVER reads the chat and so
      // has a read position, even though they can never post to it.
      const membership = await requireCampaignMember(context, args.campaignId);

      await context.chatMessageService.markRead(
        args.campaignId,
        membership.UserId.toString(),
        args.cursor,
      );

      return true;
    } catch (error) {
      toGraphQLError(error);
    }
  },
};
