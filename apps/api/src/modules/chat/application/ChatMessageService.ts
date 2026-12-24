import {
  canAuthorChatMessageVisibility,
  canDeleteChatMessage,
  canEditChatMessage,
  canViewChatMessage,
  type CampaignRole,
  ChatMessage,
  ChatMessageId,
  type ChatMessageCursor,
  type ChatMessagePage,
  type ChatMessageRepository,
  ChatMessageVisibility,
  CampaignMemberRepository,
  type ChatReadRepository,
  compareChatMessageCursors,
  decodeChatMessageCursor,
  encodeChatMessageCursor,
  filterChatMessagesByVisibility,
  ForbiddenError,
  hasPermission,
  NotFoundError,
  UserId,
  ValidationError,
} from "@campaignos/domain";

import { resolveCampaignRecipients } from "../../../shared/campaignRecipients";
import {
  clampFeedLimit,
  type FeedResumeCursor,
  FEED_SCAN_PAGE_SIZE,
  MAX_FEED_PAGE_SIZE,
  scanVisiblePage,
} from "../../../shared/visibleFeedScan";

/** ChatMessage's own cap, applied before the membership lookup too. */
const MAX_WHISPER_RECIPIENTS = 20;

// Page size when the caller names none.
const DEFAULT_PAGE_SIZE = 50;

/**
 * Skew allowed for a write that was stamped before a read but committed after
 * it.
 *
 * A message's `createdAt`/`editedAt`/`deletedAt` is stamped by the app before
 * its write commits, so a row can become visible a moment after a read that
 * missed it while carrying a time from before that read. Two things back off
 * by this much: the `syncedAt` a page hands out (taken before the read, see
 * the chat Query resolvers), and the first read of a reconnect catch-up
 * (`listVisibleCampaignMessagesSince`). Either re-delivers a little instead of
 * skipping a row — harmless, since the feed merges by id.
 */
export const CHAT_SYNC_SKEW_MS = 5_000;

/** Who a visibility-filtered read is for. */
export interface ChatViewer {
  userId: string;
  role: CampaignRole;
}

export interface VisibleChatFeedOptions {
  /** Caller-requested page size; defaulted and clamped here. */
  limit?: number | null;
  /**
   * Told how many rows each internal read examined, so a caller with an
   * execution budget can charge for rows the returned page does not show.
   */
  onRowsExamined?: (rows: number) => void;
}

export interface VisibleChatMessages {
  messages: ChatMessage[];
  /** Describes the *filtered* feed — see shared/visibleFeedScan.ts. */
  hasMore: boolean;
}

export interface VisibleChatMessagePage extends VisibleChatMessages {
  /** Where the next page starts, or null when there is none. */
  resume: FeedResumeCursor | null;
}

/**
 * Ceiling on the unread count. Past this the exact number stops being
 * information a person acts on — "99+" and "312" prompt the same behaviour —
 * and counting further would mean walking an unbounded backlog on every
 * campaign load. The cap is also what keeps the count query bounded despite
 * the visibility filter, which can only be applied after rows are read.
 */
const MAX_UNREAD_COUNT = 99;

// Most pages one unread count may walk. Each page is MAX_UNREAD_COUNT + 1
// rows, so this bounds a request to ~2,500 rows however much of a member's
// backlog is hidden from them.
const MAX_UNREAD_PAGES = 25;

export interface SendChatMessageDto {
  campaignId: string;
  authorUserId: string;
  body: string;
  visibility?: ChatMessageVisibility;
  recipientUserIds?: string[];
  inCharacter?: boolean;
}

export interface EditChatMessageDto {
  messageId: string;
  editorUserId: string;
  body: string;
  // The calling API token's campaign restriction, when it has one. The
  // campaign is a property of the message rather than an argument, so the
  // resolver cannot run requireCampaignMember before loading it.
  allowedCampaignIds?: readonly string[];
}

export interface DeleteChatMessageDto {
  messageId: string;
  actorUserId: string;
  allowedCampaignIds?: readonly string[];
}

export interface UnreadChatCount {
  count: number;
  // True when the real number is above MAX_UNREAD_COUNT — what a client
  // renders as "99+".
  capped: boolean;
  /**
   * The encoded cursor of the newest message this count examined that the
   * member may read, or null if it examined none.
   *
   * What lets a client add live arrivals on top of the count without counting
   * one twice or dropping one. A message's live event and this count's read
   * race each other: the event can land after a count that already included
   * the message (counted twice), or before a count that did not (dropped, when
   * the client cleared its local tally on the count's arrival). Comparing each
   * arrival against this position instead answers both — anything at or before
   * it was the count's to include, anything after it was not.
   *
   * Only readable messages qualify, so this can never place a message the
   * member may not see. Null is exact rather than a gap: a walk that examined
   * no readable message cannot have counted one a live event will deliver.
   */
  countedThrough: string | null;
}

export class ChatMessageService {
  constructor(
    private readonly repository: ChatMessageRepository,
    private readonly campaignMemberRepository: CampaignMemberRepository,
    private readonly readRepository: ChatReadRepository,
  ) {}

  async sendMessage(dto: SendChatMessageDto): Promise<ChatMessage> {
    // Re-derived here rather than trusted from the resolver's guard: the
    // service is also the seam the MCP server and any future caller come
    // through, and a message attributed to a non-member would be a row no
    // reader could resolve an author for.
    const membership =
      await this.campaignMemberRepository.findByCampaignAndUser(
        dto.campaignId,
        UserId.fromString(dto.authorUserId),
      );

    if (!membership) {
      throw new ValidationError("Author is not a member of this campaign.");
    }

    const visibility = dto.visibility ?? ChatMessageVisibility.PARTY;

    // The role half of the rule. The resolver's guard answers "may you post at
    // all"; this answers "may you post *here*", and it lives in the service
    // for the same reason the membership check above does — every caller has
    // to pass it, not just the GraphQL one.
    if (!canAuthorChatMessageVisibility(membership.Role, visibility)) {
      throw new ForbiddenError(
        "Your role does not allow you to post to that channel.",
      );
    }

    let recipientUserIds = dto.recipientUserIds;
    if (visibility === ChatMessageVisibility.WHISPER) {
      recipientUserIds = (
        await this.requireCampaignMembers(
          dto.campaignId,
          dto.recipientUserIds ?? [],
        )
      ).map((id) => id.toString());
    }

    const message = ChatMessage.send({
      campaignId: dto.campaignId,
      authorUserId: dto.authorUserId,
      body: dto.body,
      visibility,
      recipientUserIds,
      // Straight through, with no rule of its own to apply. Every other field
      // on this call passed a check on the way here; this one is a rendering
      // flag, and giving it a check would be the first step towards it
      // deciding something.
      inCharacter: dto.inCharacter,
    });

    await this.repository.create(message);

    return message;
  }

  /**
   * Corrects a message's wording. Returns the updated message so the caller
   * can publish it — an edit has to reach every client that already merged the
   * original, and the aggregate is what they reconcile against.
   */
  async editMessage(dto: EditChatMessageDto): Promise<ChatMessage> {
    const { message, membership } = await this.requireReadableMessage(
      dto.messageId,
      dto.editorUserId,
      dto.allowedCampaignIds,
    );

    if (!canEditChatMessage(message, membership.UserId.toString())) {
      throw new ForbiddenError("You can only edit your own messages.");
    }

    // Rewriting a message pushes new text to the whole table, which is
    // posting by another name. Demoting a member to Observer is how a table
    // mutes someone; without this they could still say anything by editing
    // an old message.
    if (!hasPermission(membership.Role, "SEND_CHAT_MESSAGE")) {
      throw new ForbiddenError(
        "Your role in this campaign can't post to the chat.",
      );
    }

    message.edit(dto.body);

    // Lost the race with a retraction: the row was deleted after it was read
    // above, and the conditional write left the tombstone alone.
    if (!(await this.repository.update(message))) {
      throw new ValidationError("This message has been deleted.");
    }

    return message;
  }

  /**
   * Loads a message the user may read, or answers NOT_FOUND exactly as edit and
   * delete do. Exposed so the edit/delete resolvers can learn the message's
   * campaign — which is not an argument — and run the campaign guard
   * (membership, token scope, the archived read-only rule) against it, without
   * turning that lookup into an existence oracle for hidden messages.
   */
  async getReadableMessage(
    messageId: string,
    userId: string,
    allowedCampaignIds?: readonly string[],
  ): Promise<ChatMessage> {
    const { message } = await this.requireReadableMessage(
      messageId,
      userId,
      allowedCampaignIds,
    );
    return message;
  }

  /** Retracts a message, leaving the tombstone the feed keeps ordering by. */
  async deleteMessage(dto: DeleteChatMessageDto): Promise<ChatMessage> {
    const { message, membership } = await this.requireReadableMessage(
      dto.messageId,
      dto.actorUserId,
      dto.allowedCampaignIds,
    );

    if (
      !canDeleteChatMessage(
        message,
        membership.UserId.toString(),
        membership.Role,
      )
    ) {
      throw new ForbiddenError(
        "Only the author or a Storyteller can delete this message.",
      );
    }

    // Idempotent on the aggregate, and the write is skipped outright so a
    // double click does not move `revisedAt` and resurface the tombstone in
    // every client's revision catch-up. The resolver still republishes it —
    // deliberately, so a client that missed the first delete event converges.
    if (message.isDeleted()) {
      return message;
    }

    message.delete();

    // False only when a concurrent retraction got there first — the message
    // is deleted either way, which is what the caller asked for.
    await this.repository.update(message);

    return message;
  }

  /**
   * Loads a message the actor is allowed to know exists, with their membership.
   *
   * A message the actor cannot *read* is reported as missing rather than
   * forbidden, and that distinction is the whole point of the helper: two
   * different errors would answer "does message X exist" for anyone willing to
   * guess ids, which is the existence oracle the feed's refill loop already
   * closes on the read path. Both halves fail the same way here.
   */
  //
  // A message outside a restricted token's campaigns fails the same way, so
  // the token cannot act on — or learn about — chat it was never granted.
  private async requireReadableMessage(
    messageId: string,
    userId: string,
    allowedCampaignIds?: readonly string[],
  ) {
    const message = await this.repository.findById(
      ChatMessageId.fromString(messageId),
    );

    if (
      !message ||
      (allowedCampaignIds &&
        allowedCampaignIds.length > 0 &&
        !allowedCampaignIds.includes(message.CampaignId))
    ) {
      throw new NotFoundError("Chat message not found.");
    }

    const membership =
      await this.campaignMemberRepository.findByCampaignAndUser(
        message.CampaignId,
        UserId.fromString(userId),
      );

    if (!membership || !canViewChatMessage(message, userId, membership.Role)) {
      throw new NotFoundError("Chat message not found.");
    }

    return { message, membership };
  }

  async listCampaignMessages(
    campaignId: string,
    before: string | null | undefined,
    limit: number,
  ): Promise<ChatMessagePage> {
    return this.repository.findByCampaignPage(
      campaignId,
      before ? decodeChatMessageCursor(before) : null,
      this.clampLimit(limit),
    );
  }

  /**
   * The reconnect path: everything said after `after`, oldest first.
   *
   * `after` is required — unlike `before` above, there is no "from the
   * beginning" reading of it. A client with nothing to catch up from should
   * page normally instead, and defaulting a missing cursor to "the start of
   * history" would turn a client bug into a full-history replay on every
   * reconnect.
   *
   * `skewMs` widens the window backwards from `after`. A message's
   * `createdAt` is stamped by the app before its insert commits, so a message
   * stamped T1 can commit after one stamped T2 > T1 that the client already
   * holds — and a strict "after T2" would then skip T1 for good. Backing off
   * re-delivers a few messages instead, which is harmless: the feed merges by
   * id. Same reasoning as the revision catch-up's `syncedAt` backoff.
   */
  async listCampaignMessagesSince(
    campaignId: string,
    after: string,
    limit: number,
    skewMs = 0,
  ): Promise<ChatMessagePage> {
    const cursor = decodeChatMessageCursor(after);

    return this.repository.findByCampaignSince(
      campaignId,
      skewMs > 0
        ? // An empty id sorts before every real one, so the window starts at
          // the very first message of the backed-off instant.
          { createdAt: new Date(cursor.createdAt.getTime() - skewMs), id: "" }
        : cursor,
      this.clampLimit(limit),
    );
  }

  /**
   * The second half of the reconnect: everything corrected or retracted since
   * the client was last in sync, oldest revision first.
   *
   * `since` is a server clock reading the client was handed with an earlier
   * page (see the `syncedAt` field), not a time the client made up. A client
   * whose own clock is a minute fast would otherwise silently skip a minute of
   * revisions on every reconnect — and the messages it skipped would be the
   * retractions it most needs.
   */
  async listCampaignRevisionsSince(
    campaignId: string,
    since: Date,
    limit: number,
    // The id of the last row a previous page of this walk returned, to resume
    // strictly after it — see ChatMessageRepository.findByCampaignRevisedSince.
    afterId?: string,
  ): Promise<ChatMessagePage> {
    return this.repository.findByCampaignRevisedSince(
      campaignId,
      since,
      this.clampLimit(limit),
      ...(afterId !== undefined ? [afterId] : []),
    );
  }

  // Defensive upper bound on a single read, authoritative regardless of
  // caller, so the repository can never receive an unbounded (or negative)
  // `take` even if a future caller forgets to clamp. Acts as a DoS backstop.
  private clampLimit(limit: number): number {
    return Math.min(Math.max(limit, 1), MAX_FEED_PAGE_SIZE);
  }

  /**
   * One page of history as `viewer` may read it, newest first, walking
   * backwards from `before` (an encoded cursor; none means "from the newest").
   *
   * The refill, its bound and what `hasMore` means are scanVisiblePage's
   * (shared/visibleFeedScan.ts) — read that before changing anything here.
   * This method supplies only what is chat's own: the read, the rule
   * (`canViewChatMessage`, the one visibility rule every chat read path uses),
   * and the cursor encoding.
   *
   * `resume.mustSeal` marks a position inside a run of messages the viewer may
   * not read: it moves them past the run, and must not tell them where the run
   * ends. Sealing is the transport's job.
   */
  async listVisibleCampaignMessages(
    campaignId: string,
    viewer: ChatViewer,
    before: string | null | undefined,
    options: VisibleChatFeedOptions = {},
  ): Promise<VisibleChatMessagePage> {
    const scan = await scanVisiblePage<ChatMessage, string | null | undefined>({
      start: before,
      readPage: async (cursor, pageSize) => {
        const page = await this.listCampaignMessages(
          campaignId,
          cursor,
          pageSize,
        );
        return { rows: page.messages, hasMore: page.hasMore };
      },
      isVisible: (message) =>
        canViewChatMessage(message, viewer.userId, viewer.role),
      positionAfter: (message) => message.EncodedCursor,
      limit: clampFeedLimit(options.limit, DEFAULT_PAGE_SIZE),
      pageSize: FEED_SCAN_PAGE_SIZE,
      onRowsExamined: options.onRowsExamined,
    });

    return {
      messages: scan.rows,
      hasMore: scan.hasMore,
      resume: scan.resume && {
        cursor: scan.resume.row.EncodedCursor,
        mustSeal: scan.resume.kind === "lastExamined",
      },
    };
  }

  /**
   * The reconnect catch-up as `viewer` may read it: walks *forwards* from
   * `after`, oldest first.
   *
   * Same filter, same refill, same bound as the history page, for the same
   * reason: `hasMore` here drives the client to reload from the top, and an
   * unfiltered one would tell a Player "at least a page's worth of messages
   * you cannot see happened while you were away". A catch-up is never paged
   * onwards, so there is no resume position to return.
   */
  async listVisibleCampaignMessagesSince(
    campaignId: string,
    viewer: ChatViewer,
    after: string,
    options: VisibleChatFeedOptions = {},
  ): Promise<VisibleChatMessages> {
    const scan = await scanVisiblePage<ChatMessage, string>({
      start: after,
      readPage: async (cursor, pageSize, readIndex) => {
        // Only the first read is backed off: it is the client's own cursor
        // that may be ahead of a late-committing message. Later reads resume
        // from a row this scan has just read, and backing those off too would
        // re-read the same window read after read.
        const page = await this.listCampaignMessagesSince(
          campaignId,
          cursor,
          pageSize,
          readIndex === 0 ? CHAT_SYNC_SKEW_MS : 0,
        );
        return { rows: page.messages, hasMore: page.hasMore };
      },
      isVisible: (message) =>
        canViewChatMessage(message, viewer.userId, viewer.role),
      positionAfter: (message) => message.EncodedCursor,
      limit: clampFeedLimit(options.limit, DEFAULT_PAGE_SIZE),
      pageSize: FEED_SCAN_PAGE_SIZE,
      onRowsExamined: options.onRowsExamined,
    });

    return { messages: scan.rows, hasMore: scan.hasMore };
  }

  /**
   * The revision catch-up as `viewer` may read it: walks revision time
   * forwards from `since`.
   *
   * Same refill discipline as the two feeds above and for the same reason: an
   * unfiltered `hasMore` here would report how many messages a Player cannot
   * see were edited or deleted while they were away.
   *
   * The position is a (revisedAt, id) pair. The first read measures from
   * `since` inclusively; every later one resumes strictly after the last row
   * the previous read returned. Resuming from its `revisedAt` alone, through
   * the same inclusive comparison, re-read that row on every read — it was
   * pushed twice, inflating the page into a spurious `hasMore` and a full
   * reload on the client — and stalled outright on a millisecond holding more
   * revisions than one read.
   */
  async listVisibleCampaignRevisionsSince(
    campaignId: string,
    viewer: ChatViewer,
    since: Date,
    options: VisibleChatFeedOptions = {},
  ): Promise<VisibleChatMessages> {
    const scan = await scanVisiblePage<
      ChatMessage,
      { at: Date; afterId: string | undefined }
    >({
      start: { at: since, afterId: undefined },
      readPage: async (position, pageSize) => {
        const page = await this.listCampaignRevisionsSince(
          campaignId,
          position.at,
          pageSize,
          position.afterId,
        );
        return { rows: page.messages, hasMore: page.hasMore };
      },
      isVisible: (message) =>
        canViewChatMessage(message, viewer.userId, viewer.role),
      // `RevisedAt` is non-null for every row this query can return — it is
      // the column the comparison selected on. A row without one has no
      // position to resume from, which ends the scan.
      positionAfter: (message) =>
        message.RevisedAt
          ? { at: message.RevisedAt, afterId: message.Id.toString() }
          : null,
      limit: clampFeedLimit(options.limit, DEFAULT_PAGE_SIZE),
      pageSize: FEED_SCAN_PAGE_SIZE,
      onRowsExamined: options.onRowsExamined,
    });

    return { messages: scan.rows, hasMore: scan.hasMore };
  }

  /**
   * Advances this member's read position, never retreats it.
   *
   * The max is taken here rather than trusted from the client because two
   * tabs, or one slow request landing after a fast one, will happily send an
   * older position after a newer one — and a read cursor that walks backwards
   * re-announces messages the user has already seen.
   */
  async markRead(
    campaignId: string,
    userId: string,
    cursor: string,
  ): Promise<void> {
    const incoming = decodeChatMessageCursor(cursor);
    const existing = await this.readRepository.find(campaignId, userId);

    if (existing && compareChatMessageCursors(incoming, existing) <= 0) {
      return;
    }

    await this.readRepository.save(campaignId, userId, incoming);
  }

  /**
   * How many messages this member has not read and *may* read.
   *
   * The visibility filter is the part that matters. Counting raw rows would
   * tell a Player exactly how many Storyteller messages and whispers they are
   * not allowed to see — the same counting oracle the paged query's refill
   * loop exists to close, arriving through a different door.
   *
   * Pages (per-page visibility filter) until MAX_UNREAD_COUNT is passed or
   * history ends, with the walk itself bounded by MAX_UNREAD_PAGES: an exact
   * count of a large backlog is not information anyone acts on.
   */
  async countUnread(
    campaignId: string,
    userId: string,
    role: CampaignRole,
    // Told how many rows each page examined, so a caller with an execution
    // budget can charge for work the returned number doesn't reflect.
    onRowsExamined?: (rows: number) => void,
  ): Promise<UnreadChatCount> {
    const readCursor = await this.readRepository.find(campaignId, userId);
    const pageSize = MAX_UNREAD_COUNT + 1;

    // Your own messages are not unread. The badge answers "has anyone said
    // something you have not seen", and posting is the strongest evidence
    // there is that you saw your own line - so counting it announces the
    // reader to themselves.
    //
    // Applied here rather than by advancing the read cursor on send, which
    // would be the same fix with a worse failure mode: the cursor is a single
    // per-member position, so writing it on send would also mark as read
    // everything *others* posted before it - including messages this member
    // has not opened the window on. This narrows what counts without moving
    // where they have read up to.
    //
    // A never-read member starts from the newest page and walks backwards;
    // everyone else walks forwards from their read position. Either way the
    // visibility filter runs per page and paging continues until the cap is
    // passed or history runs out: filtering a single raw page undercounts
    // whenever recent traffic is mostly Storyteller-only or whispers.
    let counted = 0;
    let cursor: ChatMessageCursor | null = readCursor;
    let newestReadable: ChatMessageCursor | null = null;

    for (let round = 0; round < MAX_UNREAD_PAGES; round++) {
      const page: ChatMessagePage = readCursor
        ? await this.repository.findByCampaignSince(
            campaignId,
            cursor as ChatMessageCursor,
            pageSize,
          )
        : await this.repository.findByCampaignPage(
            campaignId,
            cursor,
            pageSize,
          );

      onRowsExamined?.(page.messages.length);

      const readable = filterChatMessagesByVisibility(
        page.messages,
        userId,
        role,
      );

      for (const message of readable) {
        if (
          !newestReadable ||
          compareChatMessageCursors(message.Cursor, newestReadable) > 0
        ) {
          newestReadable = message.Cursor;
        }
      }

      // A retraction is not news. Its row stays in the feed as a tombstone,
      // and counting it announced "1 unread" with nothing behind the badge but
      // "Message deleted" — a post-and-retract made every member's icon light
      // up for a message nobody can read.
      counted += readable.filter(
        (message) => message.AuthorUserId !== userId && !message.isDeleted(),
      ).length;

      const last = page.messages[page.messages.length - 1];

      if (counted > MAX_UNREAD_COUNT || !page.hasMore || !last) {
        break;
      }

      cursor = last.Cursor;
    }

    // "N+" only when the *visible* count passed the cap. An exhausted round
    // budget with raw rows left over is not evidence of more readable
    // messages — those rows may all be whispers or Storyteller-only — and
    // flagging it turned a small count into "3+", telling a Player a large
    // hidden backlog exists. Undercounting instead is the safe failure.
    const capped = counted > MAX_UNREAD_COUNT;

    return {
      count: Math.min(counted, MAX_UNREAD_COUNT),
      capped,
      countedThrough: newestReadable
        ? encodeChatMessageCursor(newestReadable)
        : null,
    };
  }

  /**
   * A whisper addressed to someone outside the campaign is a message nobody
   * can read, and accepting it silently is how a "why didn't they get it"
   * bug report is born. Rejected rather than filtered, so the sender finds
   * out now instead of wondering later.
   *
   * Deduped and capped before the lookup, in one read for the whole set: this
   * used to walk the raw list one query at a time ahead of the domain's
   * 20-recipient cap, so one valid id repeated a few hundred thousand times
   * held a connection for minutes.
   */
  private async requireCampaignMembers(
    campaignId: string,
    userIds: string[],
  ): Promise<UserId[]> {
    return resolveCampaignRecipients(
      this.campaignMemberRepository,
      campaignId,
      userIds,
      {
        max: MAX_WHISPER_RECIPIENTS,
        tooManyMessage: `A whisper cannot have more than ${MAX_WHISPER_RECIPIENTS} recipients.`,
        notMemberMessage: "You can only whisper to members of this campaign.",
      },
    );
  }
}
