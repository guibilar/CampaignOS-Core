import {
  ChatMessage,
  ChatMessageId,
  ChatMessageVisibility,
} from "@campaignos/domain";
import type {
  ChatMessage as PrismaChatMessage,
  ChatMessageRecipient as PrismaChatMessageRecipient,
} from "@campaignos/database";

// Every read path has to hydrate recipients, because a whisper without them
// is a message the visibility filter would treat as addressed to nobody —
// which is not "hidden", it is "hidden from its own recipients". The type
// makes forgetting the `include` a compile error rather than a leak in the
// other direction.
export type PrismaChatMessageWithRecipients = PrismaChatMessage & {
  recipients: PrismaChatMessageRecipient[];
};

export class ChatMessageMapper {
  static toDomain(record: PrismaChatMessageWithRecipients): ChatMessage {
    return ChatMessage.rehydrate({
      id: ChatMessageId.fromString(record.id),
      campaignId: record.campaignId,
      authorUserId: record.authorUserId,
      body: record.body,
      visibility: record.visibility as ChatMessageVisibility,
      recipientUserIds: record.recipients.map((recipient) => recipient.userId),
      inCharacter: record.inCharacter,
      createdAt: record.createdAt,
      editedAt: record.editedAt,
      deletedAt: record.deletedAt,
    });
  }

  static toPersistence(message: ChatMessage) {
    return {
      id: message.Id.toString(),
      campaignId: message.CampaignId,
      authorUserId: message.AuthorUserId,
      body: message.Body,
      visibility: message.Visibility,
      inCharacter: message.InCharacter,
      createdAt: message.CreatedAt,
      recipients: {
        create: message.RecipientUserIds.map((userId) => ({ userId })),
      },
    };
  }

  /**
   * The three columns an edit or a delete may touch, and nothing else.
   *
   * Separate from `toPersistence` rather than a reuse of it: that shape writes
   * the recipient rows, and re-sending them on an update would rewrite a
   * whisper's addressee set every time somebody fixed a typo. Who a message
   * was addressed to is settled at send time — see ChatMessageRepository.
   */
  static toUpdate(message: ChatMessage) {
    return {
      body: message.Body,
      editedAt: message.EditedAt,
      deletedAt: message.DeletedAt,
      // Derived on the aggregate, written here — the column exists to be
      // indexed, and letting it be set anywhere but alongside the two
      // timestamps it summarises is how it would drift out of step with them.
      revisedAt: message.RevisedAt,
    };
  }
}
