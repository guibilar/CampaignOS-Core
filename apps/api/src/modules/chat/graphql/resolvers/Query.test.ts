import { describe, expect, it, vi } from "vitest";
import {
  CampaignMember,
  type CampaignMemberRepository,
  ChatMessage,
  type ChatMessageRepository,
  ChatMessageVisibility,
  type ChatReadRepository,
  User,
} from "@campaignos/domain";
import { Query } from "./Query";
import type { GraphQLContext } from "../../../../graphql/context";
import { ChatMessageService } from "../../application/ChatMessageService";
import type { CampaignMemberService } from "../../../campaignMembers/application/CampaignMemberService";
import type { EntityService } from "../../../entities/application/EntityService";
import { RequestCache } from "../../../../graphql/requestCache";
import {
  isSealedCursor,
  sealCursor,
  unsealCursor,
} from "../../../../graphql/sealedCursor";

// The real service, with only its three unfiltered page reads stubbed: these
// tests drive each query end to end — guard, cursor unsealing, the service's
// visibility scan, cursor sealing — and assert on the reads it makes.
function makeChatMessageService(): ChatMessageService {
  const service = new ChatMessageService(
    {} as unknown as ChatMessageRepository,
    {} as unknown as CampaignMemberRepository,
    {} as unknown as ChatReadRepository,
  );
  vi.spyOn(service, "listCampaignMessages").mockResolvedValue({
    messages: [],
    hasMore: false,
  });
  vi.spyOn(service, "listCampaignMessagesSince").mockResolvedValue({
    messages: [],
    hasMore: false,
  });
  vi.spyOn(service, "listCampaignRevisionsSince").mockResolvedValue({
    messages: [],
    hasMore: false,
  });
  return service;
}

function makeCampaignMemberService(): CampaignMemberService {
  return { getMembership: vi.fn() } as unknown as CampaignMemberService;
}

function makeContext(
  chatMessageService: ChatMessageService,
  campaignMemberService: CampaignMemberService,
  currentUser: User | null,
): GraphQLContext {
  return {
    chatMessageService,
    campaignMemberService,
    currentUser,
    requestCache: new RequestCache(
      {} as unknown as EntityService,
      campaignMemberService,
    ),
  } as unknown as GraphQLContext;
}

const member = User.create({
  email: "member@example.com",
  password: "hashed-password-placeholder",
});

const observerMembership = CampaignMember.create({
  campaignId: "campaign-1",
  userId: member.Id,
  role: "OBSERVER",
});

const playerMembership = CampaignMember.create({
  campaignId: "campaign-1",
  userId: member.Id,
  role: "PLAYER",
});

function makeMessage(body: string) {
  return ChatMessage.send({
    campaignId: "campaign-1",
    authorUserId: "author-1",
    body,
  });
}

function makeHidden(body: string) {
  return ChatMessage.send({
    campaignId: "campaign-1",
    authorUserId: "author-1",
    body,
    visibility: ChatMessageVisibility.STORYTELLER,
  });
}

describe("chat Query.campaignChatMessages", () => {
  it("rejects with UNAUTHENTICATED when logged out", async () => {
    const context = makeContext(
      makeChatMessageService(),
      makeCampaignMemberService(),
      null,
    );

    await expect(
      Query.campaignChatMessages(
        undefined,
        { campaignId: "campaign-1" },
        context,
      ),
    ).rejects.toMatchObject({ extensions: { code: "UNAUTHENTICATED" } });
  });

  it("rejects with FORBIDDEN when not a campaign member", async () => {
    const campaignMemberService = makeCampaignMemberService();
    vi.mocked(campaignMemberService.getMembership).mockResolvedValue(null);
    const context = makeContext(
      makeChatMessageService(),
      campaignMemberService,
      member,
    );

    await expect(
      Query.campaignChatMessages(
        undefined,
        { campaignId: "campaign-1" },
        context,
      ),
    ).rejects.toMatchObject({ extensions: { code: "FORBIDDEN" } });
  });

  // Reading is gated on membership alone, so the role that cannot post can
  // still follow the conversation.
  it("returns the page to an OBSERVER", async () => {
    const chatMessageService = makeChatMessageService();
    const campaignMemberService = makeCampaignMemberService();
    vi.mocked(campaignMemberService.getMembership).mockResolvedValue(
      observerMembership,
    );
    const page = { messages: [makeMessage("hello")], hasMore: false };
    vi.mocked(chatMessageService.listCampaignMessages).mockResolvedValue(page);
    const context = makeContext(
      chatMessageService,
      campaignMemberService,
      member,
    );

    // `syncedAt` is the server's clock at read time, so it is asserted as
    // present rather than as a value — see the revisions query, which measures
    // from whatever this hands out.
    await expect(
      Query.campaignChatMessages(
        undefined,
        { campaignId: "campaign-1" },
        context,
      ),
    ).resolves.toMatchObject(page);
  });

  it("hands out a sync point from before the read, not after it", async () => {
    // A write stamped before the read but committed after it carries a time
    // earlier than the read's end; a `since` taken after the read skipped it.
    const chatMessageService = makeChatMessageService();
    const campaignMemberService = makeCampaignMemberService();
    vi.mocked(campaignMemberService.getMembership).mockResolvedValue(
      observerMembership,
    );
    let readAt = 0;
    vi.mocked(chatMessageService.listCampaignMessages).mockImplementation(
      async () => {
        readAt = Date.now();
        return { messages: [], hasMore: false };
      },
    );
    const context = makeContext(
      chatMessageService,
      campaignMemberService,
      member,
    );

    const page = await Query.campaignChatMessages(
      undefined,
      { campaignId: "campaign-1" },
      context,
    );

    expect(Date.parse(page!.syncedAt)).toBeLessThanOrEqual(readAt - 1_000);
  });

  // The internal read is a fixed size whatever the caller asks for — see the
  // MAX_ROWS_EXAMINED comment in Query.ts for why it must not follow `limit`.
  it("reads a fixed-size internal page and passes the cursor straight through", async () => {
    const chatMessageService = makeChatMessageService();
    const campaignMemberService = makeCampaignMemberService();
    vi.mocked(campaignMemberService.getMembership).mockResolvedValue(
      observerMembership,
    );
    const context = makeContext(
      chatMessageService,
      campaignMemberService,
      member,
    );

    await Query.campaignChatMessages(
      undefined,
      { campaignId: "campaign-1", before: "2024-01-01T00:00:00.000Z|msg-1" },
      context,
    );

    expect(chatMessageService.listCampaignMessages).toHaveBeenCalledWith(
      "campaign-1",
      "2024-01-01T00:00:00.000Z|msg-1",
      100,
    );
  });

  it.each([
    [0, 1],
    [-5, 1],
    [500, 3],
  ])(
    "clamps a limit of %s (returning %s of 3)",
    async (requested, expected) => {
      const chatMessageService = makeChatMessageService();
      vi.mocked(chatMessageService.listCampaignMessages).mockResolvedValue({
        messages: [makeMessage("a"), makeMessage("b"), makeMessage("c")],
        hasMore: false,
      });
      const campaignMemberService = makeCampaignMemberService();
      vi.mocked(campaignMemberService.getMembership).mockResolvedValue(
        observerMembership,
      );
      const context = makeContext(
        chatMessageService,
        campaignMemberService,
        member,
      );

      const page = await Query.campaignChatMessages(
        undefined,
        { campaignId: "campaign-1", limit: requested },
        context,
      );

      expect(page.messages).toHaveLength(expected);
      expect(chatMessageService.listCampaignMessages).toHaveBeenCalledWith(
        "campaign-1",
        undefined,
        100,
      );
    },
  );
});

describe("chat Query.campaignChatMessagesSince", () => {
  it("rejects with FORBIDDEN when not a campaign member", async () => {
    const campaignMemberService = makeCampaignMemberService();
    vi.mocked(campaignMemberService.getMembership).mockResolvedValue(null);
    const context = makeContext(
      makeChatMessageService(),
      campaignMemberService,
      member,
    );

    await expect(
      Query.campaignChatMessagesSince(
        undefined,
        { campaignId: "campaign-1", after: "2024-01-01T00:00:00.000Z|msg-1" },
        context,
      ),
    ).rejects.toMatchObject({ extensions: { code: "FORBIDDEN" } });
  });

  it("passes the catch-up cursor and clamped limit to the service", async () => {
    const chatMessageService = makeChatMessageService();
    const campaignMemberService = makeCampaignMemberService();
    vi.mocked(campaignMemberService.getMembership).mockResolvedValue(
      observerMembership,
    );
    const context = makeContext(
      chatMessageService,
      campaignMemberService,
      member,
    );

    await Query.campaignChatMessagesSince(
      undefined,
      {
        campaignId: "campaign-1",
        after: "2024-01-01T00:00:00.000Z|msg-1",
        limit: 5000,
      },
      context,
    );

    // Backed off on the first read, so a message stamped just before the
    // client's newest but committed after it is still picked up.
    expect(chatMessageService.listCampaignMessagesSince).toHaveBeenCalledWith(
      "campaign-1",
      "2024-01-01T00:00:00.000Z|msg-1",
      100,
      5_000,
    );
  });
});

/**
 * The counting oracle these tests exist for: a page filtered after fetching,
 * reported alongside the *unfiltered* `hasMore`, tells a Player exactly how
 * many messages in that window were not for them — and paging the cursor
 * backwards turns that into a measurement of how much the Storyteller is
 * whispering.
 */
describe("chat Query.campaignChatMessages — hidden messages", () => {
  function contextWith(
    pages: Array<{ messages: ChatMessage[]; hasMore: boolean }>,
  ) {
    const chatMessageService = makeChatMessageService();
    const campaignMemberService = makeCampaignMemberService();
    vi.mocked(campaignMemberService.getMembership).mockResolvedValue(
      playerMembership,
    );
    let round = 0;
    vi.mocked(chatMessageService.listCampaignMessages).mockImplementation(
      async () => pages[Math.min(round++, pages.length - 1)],
    );
    return {
      context: makeContext(chatMessageService, campaignMemberService, member),
      chatMessageService,
    };
  }

  it("filters out messages the viewer may not read", async () => {
    const { context } = contextWith([
      {
        messages: [makeMessage("visible"), makeHidden("secret")],
        hasMore: false,
      },
    ]);

    const page = await Query.campaignChatMessages(
      undefined,
      { campaignId: "campaign-1", limit: 10 },
      context,
    );

    expect(page.messages.map((m: ChatMessage) => m.Body)).toEqual(["visible"]);
  });

  it("keeps reading until the filtered page is full", async () => {
    const { context, chatMessageService } = contextWith([
      { messages: [makeHidden("a"), makeHidden("b")], hasMore: true },
      { messages: [makeMessage("c"), makeMessage("d")], hasMore: false },
    ]);

    const page = await Query.campaignChatMessages(
      undefined,
      { campaignId: "campaign-1", limit: 2 },
      context,
    );

    expect(page.messages.map((m: ChatMessage) => m.Body)).toEqual(["c", "d"]);
    expect(page.hasMore).toBe(false);
    expect(chatMessageService.listCampaignMessages).toHaveBeenCalledTimes(2);
  });

  function hiddenRun(count: number) {
    return Array.from({ length: count }, (_, index) => makeHidden(`h${index}`));
  }

  // What stops the refill from walking a whole campaign of whispers on one
  // request. A short page with hasMore:true is honest here — rows do remain.
  it("stops after a fixed number of rows examined", async () => {
    const { context, chatMessageService } = contextWith([
      { messages: hiddenRun(100), hasMore: true },
    ]);

    const page = await Query.campaignChatMessages(
      undefined,
      { campaignId: "campaign-1", limit: 5 },
      context,
    );

    expect(page.messages).toEqual([]);
    expect(page.hasMore).toBe(true);
    expect(chatMessageService.listCampaignMessages).toHaveBeenCalledTimes(4);
  });

  // The budget used to be four reads of `limit` rows, so `limit: 1` turned an
  // empty page with hasMore:true into "at least four hidden messages sit
  // here". The threshold must not move with what the caller asks for.
  it.each([1, 50, 100])(
    "examines the same number of rows at limit %s",
    async (limit) => {
      const { context, chatMessageService } = contextWith([
        { messages: hiddenRun(100), hasMore: true },
      ]);

      await Query.campaignChatMessages(
        undefined,
        { campaignId: "campaign-1", limit },
        context,
      );

      expect(chatMessageService.listCampaignMessages).toHaveBeenCalledTimes(4);
      for (const call of vi.mocked(chatMessageService.listCampaignMessages).mock
        .calls) {
        expect(call[2]).toBe(100);
      }
    },
  );

  it("advances the cursor past hidden messages between reads", async () => {
    const hidden = makeHidden("a");
    const { context, chatMessageService } = contextWith([
      { messages: [hidden], hasMore: true },
      { messages: [makeMessage("b")], hasMore: false },
    ]);

    await Query.campaignChatMessages(
      undefined,
      { campaignId: "campaign-1", limit: 1 },
      context,
    );

    expect(chatMessageService.listCampaignMessages).toHaveBeenNthCalledWith(
      2,
      "campaign-1",
      hidden.EncodedCursor,
      100,
    );
  });

  // Paging from the last *visible* message re-read an exhausted hidden run on
  // every request: an empty page with an unchanged cursor, forever.
  // ...but that row is hidden, and its `createdAt|id` in the clear told the
  // player a Storyteller message exists and when. So it goes out sealed.
  it("hands out the last examined row, sealed, as nextCursor after a hidden run", async () => {
    const run = hiddenRun(100);
    const { context } = contextWith([{ messages: run, hasMore: true }]);
    const scope = {
      feed: "chat" as const,
      campaignId: "campaign-1",
      viewerId: member.Id.toString(),
    };

    const page = await Query.campaignChatMessages(
      undefined,
      { campaignId: "campaign-1", limit: 5 },
      context,
    );

    expect(page.messages).toEqual([]);
    expect(isSealedCursor(page.nextCursor)).toBe(true);
    expect(page.nextCursor).not.toContain(run[run.length - 1].Id.toString());
    expect(unsealCursor(page.nextCursor, scope)).toBe(
      run[run.length - 1].EncodedCursor,
    );
  });

  it("pages from the last message returned, never a hidden row read past it", async () => {
    const visible = makeMessage("a");
    const hidden = makeHidden("x");
    const { context } = contextWith([
      { messages: [visible, hidden], hasMore: true },
    ]);

    const page = await Query.campaignChatMessages(
      undefined,
      { campaignId: "campaign-1", limit: 1 },
      context,
    );

    expect(page.messages).toEqual([visible]);
    expect(page.hasMore).toBe(true);
    expect(page.nextCursor).toBe(visible.EncodedCursor);
  });

  it("accepts its own sealed nextCursor as the next request's cursor", async () => {
    const hidden = makeHidden("x");
    const { context, chatMessageService } = contextWith([
      { messages: [], hasMore: false },
    ]);
    const sealed = sealCursor(hidden.EncodedCursor, {
      feed: "chat",
      campaignId: "campaign-1",
      viewerId: member.Id.toString(),
    });

    await Query.campaignChatMessages(
      undefined,
      { campaignId: "campaign-1", before: sealed, limit: 5 },
      context,
    );

    expect(chatMessageService.listCampaignMessages).toHaveBeenCalledWith(
      "campaign-1",
      hidden.EncodedCursor,
      100,
    );
  });

  it("rejects a sealed cursor minted for another viewer or feed", async () => {
    const hidden = makeHidden("x");
    for (const scope of [
      {
        feed: "chat" as const,
        campaignId: "campaign-1",
        viewerId: "someone-else",
      },
      {
        feed: "diceRolls" as const,
        campaignId: "campaign-1",
        viewerId: member.Id.toString(),
      },
    ]) {
      const { context, chatMessageService } = contextWith([
        { messages: [], hasMore: false },
      ]);

      await expect(
        Query.campaignChatMessages(
          undefined,
          {
            campaignId: "campaign-1",
            before: sealCursor(hidden.EncodedCursor, scope),
          },
          context,
        ),
      ).rejects.toMatchObject({ extensions: { code: "BAD_USER_INPUT" } });
      expect(chatMessageService.listCampaignMessages).not.toHaveBeenCalled();
    }
  });

  it("resumes from the last returned message after an overshoot", async () => {
    const messages = [makeMessage("a"), makeMessage("b"), makeMessage("c")];
    const { context } = contextWith([{ messages, hasMore: false }]);

    const page = await Query.campaignChatMessages(
      undefined,
      { campaignId: "campaign-1", limit: 2 },
      context,
    );

    expect(page.messages.map((m: ChatMessage) => m.Body)).toEqual(["a", "b"]);
    expect(page.hasMore).toBe(true);
    expect(page.nextCursor).toBe(messages[1].EncodedCursor);
  });

  // Rows examined past the last visible one, with nothing beyond them, are not
  // "more": they were all refused, and saying hasMore would count them.
  it("reports no more when only refused rows were left over", async () => {
    const { context } = contextWith([
      {
        messages: [makeMessage("a"), makeHidden("x"), makeHidden("y")],
        hasMore: false,
      },
    ]);

    const page = await Query.campaignChatMessages(
      undefined,
      { campaignId: "campaign-1", limit: 1 },
      context,
    );

    expect(page.messages).toHaveLength(1);
    expect(page.hasMore).toBe(false);
    expect(page.nextCursor).toBeNull();
  });
});

describe("chat Query.campaignChatMessagesSince — hidden messages", () => {
  it("filters the catch-up too, and refills rather than reporting a raw hasMore", async () => {
    const chatMessageService = makeChatMessageService();
    const campaignMemberService = makeCampaignMemberService();
    vi.mocked(campaignMemberService.getMembership).mockResolvedValue(
      playerMembership,
    );
    const pages = [
      { messages: [makeHidden("a"), makeHidden("b")], hasMore: true },
      { messages: [makeMessage("c")], hasMore: false },
    ];
    let round = 0;
    vi.mocked(chatMessageService.listCampaignMessagesSince).mockImplementation(
      async () => pages[Math.min(round++, pages.length - 1)],
    );
    const context = makeContext(
      chatMessageService,
      campaignMemberService,
      member,
    );

    const page = await Query.campaignChatMessagesSince(
      undefined,
      {
        campaignId: "campaign-1",
        after: "2024-01-01T00:00:00.000Z|msg-1",
        limit: 2,
      },
      context,
    );

    expect(page.messages.map((m: ChatMessage) => m.Body)).toEqual(["c"]);
    expect(page.hasMore).toBe(false);
  });
});

describe("chat Query.campaignChatRevisionsSince", () => {
  function makeRevised(body: string, revisedTo: string) {
    const message = makeMessage(body);
    message.edit(revisedTo);
    return message;
  }

  it("rejects with FORBIDDEN when not a campaign member", async () => {
    const campaignMemberService = makeCampaignMemberService();
    vi.mocked(campaignMemberService.getMembership).mockResolvedValue(null);
    const context = makeContext(
      makeChatMessageService(),
      campaignMemberService,
      member,
    );

    await expect(
      Query.campaignChatRevisionsSince(
        undefined,
        { campaignId: "campaign-1", since: "2026-06-01T10:00:00.000Z" },
        context,
      ),
    ).rejects.toMatchObject({ extensions: { code: "FORBIDDEN" } });
  });

  it("parses the timestamp and clamps the limit", async () => {
    const chatMessageService = makeChatMessageService();
    const campaignMemberService = makeCampaignMemberService();
    vi.mocked(campaignMemberService.getMembership).mockResolvedValue(
      playerMembership,
    );
    const context = makeContext(
      chatMessageService,
      campaignMemberService,
      member,
    );

    await Query.campaignChatRevisionsSince(
      undefined,
      {
        campaignId: "campaign-1",
        since: "2026-06-01T10:00:00.000Z",
        limit: 5000,
      },
      context,
    );

    expect(chatMessageService.listCampaignRevisionsSince).toHaveBeenCalledWith(
      "campaign-1",
      new Date("2026-06-01T10:00:00.000Z"),
      100,
      undefined,
    );
  });

  /**
   * A garbage `since` becomes an Invalid Date, which compares false against
   * every row — so the failure would arrive as silence, telling the client
   * nothing had changed while it went on showing text that was withdrawn.
   */
  it("rejects a malformed timestamp rather than failing as silence", async () => {
    const campaignMemberService = makeCampaignMemberService();
    vi.mocked(campaignMemberService.getMembership).mockResolvedValue(
      playerMembership,
    );
    const context = makeContext(
      makeChatMessageService(),
      campaignMemberService,
      member,
    );

    await expect(
      Query.campaignChatRevisionsSince(
        undefined,
        { campaignId: "campaign-1", since: "last tuesday" },
        context,
      ),
    ).rejects.toMatchObject({ extensions: { code: "BAD_USER_INPUT" } });
  });

  // Parses fine as a JS Date, then failed in Postgres as a range error and
  // reached the client as a masked "Unexpected error."
  it("rejects a timestamp outside the years the database holds", async () => {
    const campaignMemberService = makeCampaignMemberService();
    vi.mocked(campaignMemberService.getMembership).mockResolvedValue(
      playerMembership,
    );
    const chatMessageService = makeChatMessageService();
    const context = makeContext(
      chatMessageService,
      campaignMemberService,
      member,
    );

    await expect(
      Query.campaignChatRevisionsSince(
        undefined,
        { campaignId: "campaign-1", since: "-100000-01-01T00:00:00Z" },
        context,
      ),
    ).rejects.toMatchObject({ extensions: { code: "BAD_USER_INPUT" } });
    expect(
      chatMessageService.listCampaignRevisionsSince,
    ).not.toHaveBeenCalled();
  });

  // The same filter the two feeds run, for the same reason: an unfiltered
  // answer here would report how many messages a Player cannot see were
  // edited or retracted while they were away.
  it("filters out revisions to messages the viewer cannot read", async () => {
    const chatMessageService = makeChatMessageService();
    const campaignMemberService = makeCampaignMemberService();
    vi.mocked(campaignMemberService.getMembership).mockResolvedValue(
      playerMembership,
    );
    const hidden = makeHidden("secret");
    hidden.edit("still secret");
    vi.mocked(chatMessageService.listCampaignRevisionsSince).mockResolvedValue({
      messages: [makeRevised("visible", "corrected"), hidden],
      hasMore: false,
    });
    const context = makeContext(
      chatMessageService,
      campaignMemberService,
      member,
    );

    const result = await Query.campaignChatRevisionsSince(
      undefined,
      { campaignId: "campaign-1", since: "2026-06-01T10:00:00.000Z" },
      context,
    );

    expect(result.messages).toHaveLength(1);
    expect(result.messages[0].Body).toBe("corrected");
  });

  // Resuming from the last row's revisedAt alone, through the repository's
  // inclusive comparison, re-read that row on every later read: it came back
  // twice, which inflated the page into a spurious hasMore and a full reload.
  it("resumes strictly after the last row read, by (revisedAt, id)", async () => {
    const chatMessageService = makeChatMessageService();
    const campaignMemberService = makeCampaignMemberService();
    vi.mocked(campaignMemberService.getMembership).mockResolvedValue(
      playerMembership,
    );
    const hidden = Array.from({ length: 100 }, (_, index) => {
      const message = makeHidden(`h${index}`);
      message.edit(`h${index}!`);
      return message;
    });
    const visible = makeRevised("visible", "corrected");
    const pages = [
      { messages: hidden, hasMore: true },
      { messages: [visible], hasMore: false },
    ];
    let read = 0;
    vi.mocked(chatMessageService.listCampaignRevisionsSince).mockImplementation(
      async () => pages[Math.min(read++, pages.length - 1)],
    );
    const context = makeContext(
      chatMessageService,
      campaignMemberService,
      member,
    );

    const result = await Query.campaignChatRevisionsSince(
      undefined,
      { campaignId: "campaign-1", since: "2026-06-01T10:00:00.000Z", limit: 5 },
      context,
    );

    const last = hidden[hidden.length - 1];
    expect(
      chatMessageService.listCampaignRevisionsSince,
    ).toHaveBeenNthCalledWith(
      2,
      "campaign-1",
      last.RevisedAt,
      100,
      last.Id.toString(),
    );
    expect(result.messages).toEqual([visible]);
    expect(result.hasMore).toBe(false);
  });
});
