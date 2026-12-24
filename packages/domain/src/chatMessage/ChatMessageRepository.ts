import type { ChatMessage } from "./ChatMessage";
import type { ChatMessageCursor } from "./ChatMessageCursor";
import type { ChatMessageId } from "./ChatMessageId";

export interface ChatMessagePage {
  messages: ChatMessage[];
  hasMore: boolean;
}

export interface ChatMessageRepository {
  findById(id: ChatMessageId): Promise<ChatMessage | null>;

  /**
   * Newest-first page of a campaign's chat, ordered by
   * `(createdAt DESC, id DESC)`. `before` excludes the message at that cursor
   * and everything newer than it, compared as a tuple — see
   * ChatMessageCursor for why the id half is load-bearing.
   */
  findByCampaignPage(
    campaignId: string,
    before: ChatMessageCursor | null,
    limit: number,
  ): Promise<ChatMessagePage>;

  /**
   * Oldest-first messages strictly newer than `after`, capped at `limit`.
   *
   * This is the reconnect path, not a second pagination API. A subscription
   * that drops mid-session (a laptop sleeping, a phone changing network)
   * resubscribes with no memory of what it missed — graphql-yoga's pub/sub
   * has no replay — so the client asks for everything after the newest
   * message it already holds. Oldest-first because the client appends it in
   * arrival order; `hasMore` tells it the gap was larger than one page and
   * the feed should be reloaded from the top instead of stitched.
   */
  findByCampaignSince(
    campaignId: string,
    after: ChatMessageCursor,
    limit: number,
  ): Promise<ChatMessagePage>;

  /**
   * Messages corrected or retracted strictly after `since`, oldest revision
   * first, capped at `limit`.
   *
   * The other half of the reconnect story. `findByCampaignSince` walks
   * `createdAt` and so can only ever return messages that did not exist when
   * the client left; an edit to a message from an hour ago is invisible to it,
   * and without this a retracted message would sit on a reconnected client's
   * screen for the rest of the session with its text intact.
   *
   * `hasMore` means the same thing it does above: the gap outran one page, so
   * the client should reload rather than stitch.
   *
   * Without `afterId` the comparison is inclusive (`revisedAt >= since`) — the
   * first read of a catch-up, see the Prisma implementation for why. With it,
   * the read resumes strictly after the `(revisedAt, id)` position of a row a
   * previous page already returned, so a loop walking several pages neither
   * re-reads its own last row nor stalls on a millisecond holding more
   * revisions than one page.
   */
  findByCampaignRevisedSince(
    campaignId: string,
    since: Date,
    limit: number,
    afterId?: string,
  ): Promise<ChatMessagePage>;

  create(message: ChatMessage): Promise<void>;

  /**
   * Persists a correction or a retraction.
   *
   * Only the three mutable columns travel — body, `editedAt`, `deletedAt`.
   * Recipients are deliberately not rewritten: a whisper's addressees are the
   * set its visibility check was decided against, and re-sending them on every
   * edit would make a bug in the mapper able to silently re-address a message
   * that people have already read.
   *
   * Conditional on the stored row still being live, and reports whether it
   * was: an edit and a retraction both start from a read, so without the
   * condition an edit that read the message just before a Storyteller deleted
   * it wrote `deletedAt: null` and the new text straight over the tombstone.
   * Returns false when the row had been retracted in between — nothing was
   * written.
   */
  update(message: ChatMessage): Promise<boolean>;
}
