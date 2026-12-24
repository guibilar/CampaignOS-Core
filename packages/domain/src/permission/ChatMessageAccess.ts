import type { CampaignRole } from "../campaignMember";
import type { ChatMessage } from "../chatMessage";
import { ChatMessageVisibility } from "../chatMessage";
import { isStorytellerTier } from "./StorytellerTier";

/**
 * Whether `userId` (a member of the message's campaign, with `role`) may read
 * this message. The single place the rule is decided — the query, the
 * catch-up query and the subscription's `resolve` all route through it, and
 * the reason they must is that a divergence between them is not a display bug,
 * it is a Storyteller's plot on a player's screen.
 *
 * The author always sees their own message, including a whisper they sent and
 * a Storyteller message they wrote before being demoted. Anything else would
 * make the sender's own feed disagree with what they just typed.
 */
export function canViewChatMessage(
  message: ChatMessage,
  userId: string,
  role: CampaignRole,
): boolean {
  if (message.AuthorUserId === userId) {
    return true;
  }

  switch (message.Visibility) {
    case ChatMessageVisibility.PARTY:
      return true;
    // A role check, deliberately re-evaluated against the reader's *current*
    // role: a demoted Co-Storyteller loses the channel's history too, not just
    // its future.
    case ChatMessageVisibility.STORYTELLER:
      return isStorytellerTier(role);
    // A fixed set resolved when the whisper was sent. Storyteller-tier roles
    // get no override here — "I quietly tell only Marcus" is a sentence a
    // player is entitled to say without the Storyteller reading it, and a
    // Storyteller who needs the whole log has the database.
    case ChatMessageVisibility.WHISPER:
      return message.RecipientUserIds.includes(userId);
  }
}

export function filterChatMessagesByVisibility(
  messages: ChatMessage[],
  userId: string,
  role: CampaignRole,
): ChatMessage[] {
  return messages.filter((message) =>
    canViewChatMessage(message, userId, role),
  );
}

/**
 * Whether `userId` may correct this message.
 *
 * The author alone, and no one else — not a Storyteller, not the Owner.
 * Deleting someone else's message removes a line from the log; editing one
 * *replaces* it, and a table where the Storyteller can put words in a player's
 * mouth is a different product. Moderation is `canDeleteChatMessage` below.
 *
 * Deliberately independent of the reader's current role: an author demoted out
 * of the Storyteller tier can still fix a typo in what they wrote, for the same
 * reason `canViewChatMessage` lets them keep reading it.
 */
export function canEditChatMessage(
  message: ChatMessage,
  userId: string,
): boolean {
  return message.AuthorUserId === userId;
}

/**
 * Whether `userId` (with `role`) may retract this message.
 *
 * The author, or a Storyteller-tier role acting as moderator. Gated on
 * `canViewChatMessage` first, which is what keeps the Storyteller half honest:
 * whispers are not readable by the tier (see above), so they are not
 * moderatable by it either. Without that conjunction a Storyteller could delete a
 * private exchange they were never allowed to read — and, by watching which
 * ids the call accepts, learn that the exchange existed.
 */
export function canDeleteChatMessage(
  message: ChatMessage,
  userId: string,
  role: CampaignRole,
): boolean {
  if (!canViewChatMessage(message, userId, role)) {
    return false;
  }

  return message.AuthorUserId === userId || isStorytellerTier(role);
}

/**
 * Whether `role` may *send* at this level.
 *
 * Note the deliberate divergence from `canAuthorNoteVisibility`, which
 * reserves `TARGETED` notes for the Storyteller tier: a targeted note is a
 * handout, which is a Storyteller tool, while a whisper is ordinary play.
 * Players may whisper. Only the `STORYTELLER` channel is tier-gated, and
 * `OBSERVER` may send nothing at all — that is `SEND_CHAT_MESSAGE`'s job, and
 * this function assumes the caller has already checked it.
 */
export function canAuthorChatMessageVisibility(
  role: CampaignRole,
  visibility: ChatMessageVisibility,
): boolean {
  if (visibility === ChatMessageVisibility.STORYTELLER) {
    return isStorytellerTier(role);
  }

  return true;
}
