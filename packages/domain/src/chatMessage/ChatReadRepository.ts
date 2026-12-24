import type { ChatMessageCursor } from "./ChatMessageCursor";

/**
 * Where each member has read up to in a campaign's chat.
 *
 * A cursor per (campaign, user), not a row per message read. The feed is
 * totally ordered — that is what the `(createdAt, id)` cursor buys — so a
 * single position answers "what is new for me" exactly, and a read table
 * would grow with messages × members for no extra information.
 *
 * Deliberately not folded into `WorkspaceState`, which is the other
 * per-user-per-campaign blob in the system: that one is window layout, it is
 * rewritten on every drag, and putting a marker that moves on every glance at
 * the chat into the same row would make "I moved a window" and "I read a
 * message" contend for one write.
 */
export interface ChatReadRepository {
  find(campaignId: string, userId: string): Promise<ChatMessageCursor | null>;

  /**
   * Stores `cursor` as this member's read position — but only if it is ahead
   * of the stored one, decided atomically with the write. A position never
   * moves backwards, even when two saves race (see
   * `compareChatMessageCursors`).
   */
  save(
    campaignId: string,
    userId: string,
    cursor: ChatMessageCursor,
  ): Promise<void>;
}
