import { describe, expect, it, vi } from "vitest";
import {
  type CampaignMemberRepository,
  ChatMessage,
  type ChatMessagePage,
  type ChatMessageRepository,
  ChatMessageVisibility,
  type ChatReadRepository,
  decodeChatMessageCursor,
} from "@campaignos/domain";
import {
  CHAT_SYNC_SKEW_MS,
  ChatMessageService,
  type ChatViewer,
} from "./ChatMessageService";

// The visibility-filtered reads: the scan itself is specified in
// shared/visibleFeedScan.test.ts; these pin what the chat service feeds it —
// the rule, the reads, the cursors and the clamp.

const player: ChatViewer = { userId: "player-1", role: "PLAYER" };
const storyteller: ChatViewer = { userId: "st-1", role: "STORYTELLER" };

function shown(body = "hello") {
  return ChatMessage.send({
    campaignId: "campaign-1",
    authorUserId: "author-1",
    body,
  });
}

function hidden(body = "secret") {
  return ChatMessage.send({
    campaignId: "campaign-1",
    authorUserId: "author-1",
    body,
    visibility: ChatMessageVisibility.STORYTELLER,
  });
}

function many(make: () => ChatMessage, count: number) {
  return Array.from({ length: count }, make);
}

function makeService(pages: ChatMessagePage[]) {
  const read = () => {
    const next = vi.fn<() => Promise<ChatMessagePage>>();
    for (const page of pages) {
      next.mockResolvedValueOnce(page);
    }
    next.mockResolvedValue({ messages: [], hasMore: false });
    return next;
  };
  const repository = {
    findByCampaignPage: read(),
    findByCampaignSince: read(),
    findByCampaignRevisedSince: read(),
  };
  const service = new ChatMessageService(
    repository as unknown as ChatMessageRepository,
    {} as unknown as CampaignMemberRepository,
    {} as unknown as ChatReadRepository,
  );
  return { service, repository };
}

describe("ChatMessageService.listVisibleCampaignMessages", () => {
  it("filters with the domain rule, per viewer", async () => {
    const messages = [shown("a"), hidden("b"), shown("c")];

    const forPlayer = await makeService([
      { messages, hasMore: false },
    ]).service.listVisibleCampaignMessages("campaign-1", player, null);
    const forStoryteller = await makeService([
      { messages, hasMore: false },
    ]).service.listVisibleCampaignMessages("campaign-1", storyteller, null);

    expect(forPlayer).toEqual({
      messages: [messages[0], messages[2]],
      hasMore: false,
      resume: null,
    });
    expect(forStoryteller.messages).toEqual(messages);
  });

  it("reads fixed 100-row pages whatever the limit, resuming after the last row examined", async () => {
    const first = many(hidden, 100);
    const second = [shown("found")];
    const { service, repository } = makeService([
      { messages: first, hasMore: true },
      { messages: second, hasMore: false },
    ]);

    const page = await service.listVisibleCampaignMessages(
      "campaign-1",
      player,
      null,
      { limit: 1 },
    );

    expect(page).toEqual({ messages: second, hasMore: false, resume: null });
    expect(repository.findByCampaignPage.mock.calls).toEqual([
      ["campaign-1", null, 100],
      ["campaign-1", decodeChatMessageCursor(first[99].EncodedCursor), 100],
    ]);
  });

  it("stops after 400 rows and hands back the last examined position, flagged for sealing", async () => {
    const pages = Array.from({ length: 6 }, () => ({
      messages: many(hidden, 100),
      hasMore: true,
    }));
    const { service, repository } = makeService(pages);
    const onRowsExamined = vi.fn();

    const page = await service.listVisibleCampaignMessages(
      "campaign-1",
      player,
      null,
      { limit: 50, onRowsExamined },
    );

    expect(repository.findByCampaignPage).toHaveBeenCalledTimes(4);
    expect(onRowsExamined.mock.calls).toEqual([[100], [100], [100], [100]]);
    expect(page).toEqual({
      messages: [],
      hasMore: true,
      resume: { cursor: pages[3].messages[99].EncodedCursor, mustSeal: true },
    });
  });

  it("resumes a full page from the last message returned, never a hidden row past it", async () => {
    const messages = [shown("a"), shown("b"), hidden("x"), shown("c")];
    const { service } = makeService([{ messages, hasMore: true }]);

    const page = await service.listVisibleCampaignMessages(
      "campaign-1",
      player,
      null,
      { limit: 2 },
    );

    expect(page).toEqual({
      messages: [messages[0], messages[1]],
      hasMore: true,
      resume: { cursor: messages[1].EncodedCursor, mustSeal: false },
    });
  });

  // The anti-oracle property at this level: a Player's answer is the same
  // whether or not messages they may not read exist beyond what they got.
  it("reports the same hasMore and cursor with or without hidden messages after the last visible one", async () => {
    const visible = [shown("a"), shown("b")];

    const bare = await makeService([
      { messages: visible, hasMore: false },
    ]).service.listVisibleCampaignMessages("campaign-1", player, null);
    const tailed = await makeService([
      { messages: [...visible, ...many(hidden, 98)], hasMore: true },
      { messages: many(hidden, 60), hasMore: false },
    ]).service.listVisibleCampaignMessages("campaign-1", player, null);

    expect(tailed).toEqual(bare);
    expect(tailed.hasMore).toBe(false);
  });

  it.each([
    [undefined, 50],
    [null, 50],
    [0, 1],
    [-5, 1],
    [500, 100],
  ])("clamps a limit of %s to %s", async (limit, expected) => {
    const { service } = makeService([
      { messages: many(shown, 100), hasMore: true },
      { messages: many(shown, 100), hasMore: false },
    ]);

    const page = await service.listVisibleCampaignMessages(
      "campaign-1",
      player,
      null,
      { limit },
    );

    expect(page.messages).toHaveLength(expected);
  });

  it("rejects a malformed cursor before reading anything", async () => {
    const { service, repository } = makeService([]);

    await expect(
      service.listVisibleCampaignMessages("campaign-1", player, "not-a-cursor"),
    ).rejects.toThrow();
    expect(repository.findByCampaignPage).not.toHaveBeenCalled();
  });
});

describe("ChatMessageService.listVisibleCampaignMessagesSince", () => {
  it("filters and refills, backing off only the first read", async () => {
    const first = [...many(hidden, 99), shown("early")];
    const second = [shown("late")];
    const { service, repository } = makeService([
      { messages: first, hasMore: true },
      { messages: second, hasMore: false },
    ]);
    const after = shown("anchor").EncodedCursor;
    const anchor = decodeChatMessageCursor(after);

    const page = await service.listVisibleCampaignMessagesSince(
      "campaign-1",
      player,
      after,
      { limit: 5 },
    );

    expect(page).toEqual({ messages: [first[99], second[0]], hasMore: false });
    expect(repository.findByCampaignSince.mock.calls).toEqual([
      [
        "campaign-1",
        {
          createdAt: new Date(anchor.createdAt.getTime() - CHAT_SYNC_SKEW_MS),
          id: "",
        },
        100,
      ],
      ["campaign-1", decodeChatMessageCursor(first[99].EncodedCursor), 100],
    ]);
  });

  it("does not report a raw hasMore for a gap of hidden messages", async () => {
    const { service } = makeService([
      { messages: many(hidden, 100), hasMore: true },
      { messages: many(hidden, 10), hasMore: false },
    ]);

    await expect(
      service.listVisibleCampaignMessagesSince(
        "campaign-1",
        player,
        shown().EncodedCursor,
      ),
    ).resolves.toEqual({ messages: [], hasMore: false });
  });
});

describe("ChatMessageService.listVisibleCampaignRevisionsSince", () => {
  function revised(message: ChatMessage) {
    message.edit(`${message.Body}!`);
    return message;
  }

  it("filters, and resumes strictly after the last row read by (revisedAt, id)", async () => {
    const first = [...many(() => revised(hidden()), 99), revised(hidden())];
    const second = [revised(shown("fixed"))];
    const { service, repository } = makeService([
      { messages: first, hasMore: true },
      { messages: second, hasMore: false },
    ]);
    const since = new Date("2024-01-01T00:00:00.000Z");

    const page = await service.listVisibleCampaignRevisionsSince(
      "campaign-1",
      player,
      since,
    );

    expect(page).toEqual({ messages: second, hasMore: false });
    expect(repository.findByCampaignRevisedSince.mock.calls).toEqual([
      ["campaign-1", since, 100],
      ["campaign-1", first[99].RevisedAt, 100, first[99].Id.toString()],
    ]);
  });

  it("stops at the row budget with hasMore, which tells the client to reload", async () => {
    const { service, repository } = makeService(
      Array.from({ length: 6 }, () => ({
        messages: many(() => revised(hidden()), 100),
        hasMore: true,
      })),
    );

    await expect(
      service.listVisibleCampaignRevisionsSince(
        "campaign-1",
        player,
        new Date("2024-01-01T00:00:00.000Z"),
      ),
    ).resolves.toEqual({ messages: [], hasMore: true });
    expect(repository.findByCampaignRevisedSince).toHaveBeenCalledTimes(4);
  });
});
