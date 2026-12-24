import type { ChatMessage as DomainChatMessage } from "@campaignos/domain";
import type { GraphQLContext } from "../../../../graphql/context";

export const ChatMessage = {
  id: (message: DomainChatMessage) => message.Id.toString(),
  campaignId: (message: DomainChatMessage) => message.CampaignId,
  authorUserId: (message: DomainChatMessage) => message.AuthorUserId,
  author: (
    message: DomainChatMessage,
    _args: unknown,
    context: GraphQLContext,
  ) =>
    context.requestCache.getMembership(
      message.CampaignId,
      message.AuthorUserId,
    ),
  // No visibility filtering on these fields, unlike DiceRoll.entity: a message
  // carries no link to campaign world data, so there is nothing on it whose
  // visibility could differ from the message's own. Whether the *message*
  // reaches this viewer at all is decided one level up — in the query's refill
  // loop and the subscription's resolve — which is the only place it can be
  // decided without leaking the existence of what was filtered.
  body: (message: DomainChatMessage) => message.Body,
  visibility: (message: DomainChatMessage) => message.Visibility,
  inCharacter: (message: DomainChatMessage) => message.InCharacter,
  // Resolved to memberships so the UI can render "to Marcus, Nadia" without a
  // second round trip. Safe to expose unconditionally *because* of the line
  // above: anyone who can reach this field has already been allowed to read
  // the whisper, and its recipients are exactly the set that check consulted.
  recipients: (
    message: DomainChatMessage,
    _args: unknown,
    context: GraphQLContext,
  ) =>
    Promise.all(
      message.RecipientUserIds.map((userId) =>
        context.requestCache.getMembership(message.CampaignId, userId),
      ),
      // A recipient who has since left the campaign resolves to null; drop
      // them rather than render a blank chip in the addressee list.
    ).then((memberships) => memberships.filter((member) => member !== null)),
  createdAt: (message: DomainChatMessage) => message.CreatedAt.toISOString(),
  editedAt: (message: DomainChatMessage) =>
    message.EditedAt?.toISOString() ?? null,
  deletedAt: (message: DomainChatMessage) =>
    message.DeletedAt?.toISOString() ?? null,
  cursor: (message: DomainChatMessage) => message.EncodedCursor,
};
