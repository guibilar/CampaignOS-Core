import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  CampaignMember,
  ChatMessage,
  type ChatMessageCursor,
  type ChatMessageRepository,
  ChatMessageVisibility,
  type ChatReadRepository,
  type CampaignMemberRepository,
} from "@campaignos/domain";
import { ChatMessageService } from "./ChatMessageService";

function makeRepository(): ChatMessageRepository {
  return {
    findById: vi.fn(),
    findByCampaignPage: vi
      .fn()
      .mockResolvedValue({ messages: [], hasMore: false }),
    findByCampaignSince: vi
      .fn()
      .mockResolvedValue({ messages: [], hasMore: false }),
    findByCampaignRevisedSince: vi
      .fn()
      .mockResolvedValue({ messages: [], hasMore: false }),
    create: vi.fn(),
    update: vi.fn().mockResolvedValue(true),
  } as unknown as ChatMessageRepository;
}

function makeMemberRepository(
  membership: CampaignMember | null,
): CampaignMemberRepository {
  return {
    findByCampaignAndUser: vi.fn().mockResolvedValue(membership),
    findByCampaignAndUsers: vi
      .fn()
      .mockResolvedValue(membership ? [membership] : []),
  } as unknown as CampaignMemberRepository;
}

function makeReadRepository(
  stored: ChatMessageCursor | null = null,
): ChatReadRepository {
  return {
    find: vi.fn().mockResolvedValue(stored),
    save: vi.fn(),
  } as unknown as ChatReadRepository;
}

const authorUserId = "6f1a2b3c-4d5e-6f70-8192-a3b4c5d6e7f8";

function makeMembership(
  role: CampaignMember["Role"] = "PLAYER",
): CampaignMember {
  return CampaignMember.create({
    campaignId: "campaign-1",
    userId: { toString: () => authorUserId } as never,
    role,
  });
}

describe("ChatMessageService.sendMessage", () => {
  let repository: ChatMessageRepository;

  beforeEach(() => {
    repository = makeRepository();
  });

  it("persists a message for a campaign member", async () => {
    const service = new ChatMessageService(
      repository,
      makeMemberRepository(makeMembership()),
      makeReadRepository(),
    );

    const message = await service.sendMessage({
      campaignId: "campaign-1",
      authorUserId,
      body: "  The door is unlocked.  ",
    });

    expect(message.Body).toBe("The door is unlocked.");
    expect(message.CampaignId).toBe("campaign-1");
    expect(repository.create).toHaveBeenCalledWith(message);
  });

  // The service is also the seam the MCP server and any future non-GraphQL
  // caller come through, so membership is re-derived here rather than
  // trusted from the resolver's guard.
  it("rejects an author who is not a member of the campaign", async () => {
    const service = new ChatMessageService(
      repository,
      makeMemberRepository(null),
      makeReadRepository(),
    );

    await expect(
      service.sendMessage({
        campaignId: "campaign-1",
        authorUserId,
        body: "hello",
      }),
    ).rejects.toThrow("Author is not a member of this campaign.");

    expect(repository.create).not.toHaveBeenCalled();
  });

  it("rejects an empty body without touching the repository", async () => {
    const service = new ChatMessageService(
      repository,
      makeMemberRepository(makeMembership()),
      makeReadRepository(),
    );

    await expect(
      service.sendMessage({
        campaignId: "campaign-1",
        authorUserId,
        body: "   ",
      }),
    ).rejects.toThrow("Chat message cannot be empty.");

    expect(repository.create).not.toHaveBeenCalled();
  });
});

describe("ChatMessageService.listCampaignMessages", () => {
  it("decodes the cursor into its (createdAt, id) halves", async () => {
    const repository = makeRepository();
    const service = new ChatMessageService(
      repository,
      makeMemberRepository(makeMembership()),
      makeReadRepository(),
    );

    await service.listCampaignMessages(
      "campaign-1",
      "2024-03-04T05:06:07.008Z|msg-1",
      30,
    );

    expect(repository.findByCampaignPage).toHaveBeenCalledWith(
      "campaign-1",
      { createdAt: new Date("2024-03-04T05:06:07.008Z"), id: "msg-1" },
      30,
    );
  });

  it("passes a null cursor when none is given", async () => {
    const repository = makeRepository();
    const service = new ChatMessageService(
      repository,
      makeMemberRepository(makeMembership()),
      makeReadRepository(),
    );

    await service.listCampaignMessages("campaign-1", null, 30);

    expect(repository.findByCampaignPage).toHaveBeenCalledWith(
      "campaign-1",
      null,
      30,
    );
  });

  it("rejects a malformed cursor rather than silently restarting the feed", async () => {
    const service = new ChatMessageService(
      makeRepository(),
      makeMemberRepository(makeMembership()),
    );

    await expect(
      service.listCampaignMessages("campaign-1", "not-a-cursor", 30),
    ).rejects.toThrow("Malformed chat cursor.");
  });

  it.each([
    [0, 1],
    [-1, 1],
    [1000, 100],
  ])("clamps a limit of %s to %s", async (requested, expected) => {
    const repository = makeRepository();
    const service = new ChatMessageService(
      repository,
      makeMemberRepository(makeMembership()),
      makeReadRepository(),
    );

    await service.listCampaignMessages("campaign-1", null, requested);

    expect(repository.findByCampaignPage).toHaveBeenCalledWith(
      "campaign-1",
      null,
      expected,
    );
  });
});

describe("ChatMessageService.listCampaignMessagesSince", () => {
  it("decodes the catch-up cursor and clamps the limit", async () => {
    const repository = makeRepository();
    const service = new ChatMessageService(
      repository,
      makeMemberRepository(makeMembership()),
      makeReadRepository(),
    );

    await service.listCampaignMessagesSince(
      "campaign-1",
      "2024-03-04T05:06:07.008Z|msg-1",
      1000,
    );

    expect(repository.findByCampaignSince).toHaveBeenCalledWith(
      "campaign-1",
      { createdAt: new Date("2024-03-04T05:06:07.008Z"), id: "msg-1" },
      100,
    );
  });

  it("backs the window off by the skew, from the first message of that instant", async () => {
    const repository = makeRepository();
    const service = new ChatMessageService(
      repository,
      makeMemberRepository(makeMembership()),
      makeReadRepository(),
    );

    await service.listCampaignMessagesSince(
      "campaign-1",
      "2024-03-04T05:06:07.008Z|msg-1",
      30,
      5_000,
    );

    expect(repository.findByCampaignSince).toHaveBeenCalledWith(
      "campaign-1",
      { createdAt: new Date("2024-03-04T05:06:02.008Z"), id: "" },
      30,
    );
  });

  it("rejects a malformed cursor", async () => {
    const service = new ChatMessageService(
      makeRepository(),
      makeMemberRepository(makeMembership()),
    );

    await expect(
      service.listCampaignMessagesSince("campaign-1", "", 30),
    ).rejects.toThrow("Malformed chat cursor.");
  });
});

describe("ChatMessageService message ordering contract", () => {
  it("returns whatever page the repository produced, unreordered", async () => {
    const repository = makeRepository();
    const page = { messages: [] as ChatMessage[], hasMore: true };
    vi.mocked(repository.findByCampaignPage).mockResolvedValue(page);
    const service = new ChatMessageService(
      repository,
      makeMemberRepository(makeMembership()),
      makeReadRepository(),
    );

    await expect(
      service.listCampaignMessages("campaign-1", null, 30),
    ).resolves.toBe(page);
  });
});

describe("ChatMessageService.sendMessage — visibility", () => {
  it.each(["OWNER", "STORYTELLER", "CO_STORYTELLER"] as const)(
    "lets a %s post to the Storyteller channel",
    async (role) => {
      const repository = makeRepository();
      const service = new ChatMessageService(
        repository,
        makeMemberRepository(makeMembership(role)),
        makeReadRepository(),
      );

      const message = await service.sendMessage({
        campaignId: "campaign-1",
        authorUserId,
        body: "behind the screen",
        visibility: ChatMessageVisibility.STORYTELLER,
      });

      expect(message.Visibility).toBe(ChatMessageVisibility.STORYTELLER);
    },
  );

  it("refuses the Storyteller channel to a PLAYER", async () => {
    const repository = makeRepository();
    const service = new ChatMessageService(
      repository,
      makeMemberRepository(makeMembership("PLAYER")),
      makeReadRepository(),
    );

    await expect(
      service.sendMessage({
        campaignId: "campaign-1",
        authorUserId,
        body: "let me in",
        visibility: ChatMessageVisibility.STORYTELLER,
      }),
    ).rejects.toThrow("Your role does not allow you to post to that channel.");

    expect(repository.create).not.toHaveBeenCalled();
  });

  // The divergence from notes: a handout is a Storyteller tool, a whisper is
  // ordinary play.
  it("lets a PLAYER whisper", async () => {
    const repository = makeRepository();
    const service = new ChatMessageService(
      repository,
      makeMemberRepository(makeMembership("PLAYER")),
      makeReadRepository(),
    );

    const message = await service.sendMessage({
      campaignId: "campaign-1",
      authorUserId,
      body: "meet me behind the chapel",
      visibility: ChatMessageVisibility.WHISPER,
      recipientUserIds: ["6f1a2b3c-4d5e-6f70-8192-a3b4c5d6e7f9"],
    });

    expect(message.RecipientUserIds).toEqual([
      "6f1a2b3c-4d5e-6f70-8192-a3b4c5d6e7f9",
    ]);
  });

  /**
   * A whisper addressed outside the campaign is a message nobody can read.
   * Rejected rather than silently filtered, so the sender finds out now.
   */
  it("refuses a whisper to a non-member", async () => {
    const repository = makeRepository();
    const memberRepository = makeMemberRepository(makeMembership("PLAYER"));
    // The author resolves, the recipient does not.
    vi.mocked(memberRepository.findByCampaignAndUsers).mockResolvedValue([]);
    const service = new ChatMessageService(
      repository,
      memberRepository,
      makeReadRepository(),
    );

    await expect(
      service.sendMessage({
        campaignId: "campaign-1",
        authorUserId,
        body: "psst",
        visibility: ChatMessageVisibility.WHISPER,
        recipientUserIds: ["6f1a2b3c-4d5e-6f70-8192-a3b4c5d6e7f9"],
      }),
    ).rejects.toThrow("You can only whisper to members of this campaign.");

    expect(repository.create).not.toHaveBeenCalled();
  });
});

describe("ChatMessageService.markRead", () => {
  it("stores the cursor when nothing has been read yet", async () => {
    const readRepository = makeReadRepository(null);
    const service = new ChatMessageService(
      makeRepository(),
      makeMemberRepository(makeMembership()),
      readRepository,
    );

    await service.markRead(
      "campaign-1",
      authorUserId,
      "2024-03-04T05:06:07.008Z|msg-2",
    );

    expect(readRepository.save).toHaveBeenCalledWith(
      "campaign-1",
      authorUserId,
      { createdAt: new Date("2024-03-04T05:06:07.008Z"), id: "msg-2" },
    );
  });

  it("advances the cursor forwards", async () => {
    const readRepository = makeReadRepository({
      createdAt: new Date("2024-03-04T05:06:07.008Z"),
      id: "msg-1",
    });
    const service = new ChatMessageService(
      makeRepository(),
      makeMemberRepository(makeMembership()),
      readRepository,
    );

    await service.markRead(
      "campaign-1",
      authorUserId,
      "2024-03-04T05:06:09.000Z|msg-9",
    );

    expect(readRepository.save).toHaveBeenCalled();
  });

  /**
   * Two tabs, or one slow request landing after a fast one, will happily send
   * an older position after a newer one — and a badge that walks backwards
   * re-announces messages the user has already read.
   */
  it("ignores an older cursor arriving late", async () => {
    const readRepository = makeReadRepository({
      createdAt: new Date("2024-03-04T05:06:09.000Z"),
      id: "msg-9",
    });
    const service = new ChatMessageService(
      makeRepository(),
      makeMemberRepository(makeMembership()),
      readRepository,
    );

    await service.markRead(
      "campaign-1",
      authorUserId,
      "2024-03-04T05:06:07.008Z|msg-1",
    );

    expect(readRepository.save).not.toHaveBeenCalled();
  });

  it("ignores a re-send of the position already stored", async () => {
    const readRepository = makeReadRepository({
      createdAt: new Date("2024-03-04T05:06:07.008Z"),
      id: "msg-1",
    });
    const service = new ChatMessageService(
      makeRepository(),
      makeMemberRepository(makeMembership()),
      readRepository,
    );

    await service.markRead(
      "campaign-1",
      authorUserId,
      "2024-03-04T05:06:07.008Z|msg-1",
    );

    expect(readRepository.save).not.toHaveBeenCalled();
  });

  it("rejects a malformed cursor", async () => {
    const service = new ChatMessageService(
      makeRepository(),
      makeMemberRepository(makeMembership()),
      makeReadRepository(),
    );

    await expect(
      service.markRead("campaign-1", authorUserId, "nonsense"),
    ).rejects.toThrow("Malformed chat cursor.");
  });
});

describe("ChatMessageService.countUnread", () => {
  function party(body: string) {
    return ChatMessage.send({
      campaignId: "campaign-1",
      authorUserId: "someone-else",
      body,
    });
  }

  function hidden(body: string) {
    return ChatMessage.send({
      campaignId: "campaign-1",
      authorUserId: "someone-else",
      body,
      visibility: ChatMessageVisibility.STORYTELLER,
    });
  }

  it("does not count a retracted message", async () => {
    const repository = makeRepository();
    const retracted = party("taken back");
    retracted.delete();
    vi.mocked(repository.findByCampaignPage).mockResolvedValue({
      messages: [party("a"), retracted],
      hasMore: false,
    });
    const service = new ChatMessageService(
      repository,
      makeMemberRepository(makeMembership()),
      makeReadRepository(null),
    );

    await expect(
      service.countUnread("campaign-1", authorUserId, "PLAYER"),
    ).resolves.toMatchObject({ count: 1, capped: false });
  });

  it("reports the newest readable message it examined as countedThrough", async () => {
    const repository = makeRepository();
    const older = party("older");
    const newest = party("newest");
    // A Storyteller message newer than both, which a Player may not read:
    // its position must not leak through countedThrough.
    const secret = hidden("secret");
    vi.mocked(repository.findByCampaignPage).mockResolvedValue({
      messages: [secret, newest, older],
      hasMore: false,
    });
    const service = new ChatMessageService(
      repository,
      makeMemberRepository(makeMembership()),
      makeReadRepository(null),
    );

    const result = await service.countUnread(
      "campaign-1",
      authorUserId,
      "PLAYER",
    );

    const expected = [older, newest]
      .map((message) => message.EncodedCursor)
      .sort()
      .at(-1);
    expect(result.countedThrough).toBe(expected);
    expect(result.countedThrough).not.toBe(secret.EncodedCursor);
  });

  it("reports a null countedThrough when nothing readable was examined", async () => {
    const repository = makeRepository();
    vi.mocked(repository.findByCampaignPage).mockResolvedValue({
      messages: [hidden("x")],
      hasMore: false,
    });
    const service = new ChatMessageService(
      repository,
      makeMemberRepository(makeMembership()),
      makeReadRepository(null),
    );

    await expect(
      service.countUnread("campaign-1", authorUserId, "PLAYER"),
    ).resolves.toEqual({ count: 0, capped: false, countedThrough: null });
  });

  it("counts the newest page when nothing has been read", async () => {
    const repository = makeRepository();
    vi.mocked(repository.findByCampaignPage).mockResolvedValue({
      messages: [party("a"), party("b")],
      hasMore: false,
    });
    const service = new ChatMessageService(
      repository,
      makeMemberRepository(makeMembership()),
      makeReadRepository(null),
    );

    await expect(
      service.countUnread("campaign-1", authorUserId, "PLAYER"),
    ).resolves.toMatchObject({ count: 2, capped: false });
  });

  it("counts forwards from the read cursor", async () => {
    const repository = makeRepository();
    vi.mocked(repository.findByCampaignSince).mockResolvedValue({
      messages: [party("a")],
      hasMore: false,
    });
    const service = new ChatMessageService(
      repository,
      makeMemberRepository(makeMembership()),
      makeReadRepository({ createdAt: new Date(), id: "msg-1" }),
    );

    await expect(
      service.countUnread("campaign-1", authorUserId, "PLAYER"),
    ).resolves.toMatchObject({ count: 1, capped: false });
    expect(repository.findByCampaignPage).not.toHaveBeenCalled();
  });

  /**
   * The whole reason this goes through the visibility filter: a raw count
   * tells a Player exactly how many Storyteller messages and whispers they
   * are not allowed to read — the refill loop's oracle, arriving through a
   * different door.
   */
  it("does not count messages the viewer may not read", async () => {
    const repository = makeRepository();
    vi.mocked(repository.findByCampaignSince).mockResolvedValue({
      messages: [party("visible"), hidden("secret"), hidden("also secret")],
      hasMore: false,
    });
    const service = new ChatMessageService(
      repository,
      makeMemberRepository(makeMembership()),
      makeReadRepository({ createdAt: new Date(), id: "msg-1" }),
    );

    await expect(
      service.countUnread("campaign-1", authorUserId, "PLAYER"),
    ).resolves.toMatchObject({ count: 1, capped: false });
  });

  function mine(body: string) {
    return ChatMessage.send({
      campaignId: "campaign-1",
      authorUserId,
      body,
    });
  }

  /**
   * The badge answers "has anyone said something you have not seen", and
   * posting is the strongest evidence there is that you saw your own line.
   * Counting it announces the reader to themselves.
   */
  it("does not count the reader's own messages", async () => {
    const repository = makeRepository();
    vi.mocked(repository.findByCampaignSince).mockResolvedValue({
      messages: [mine("just sent this"), party("a reply")],
      hasMore: false,
    });
    const service = new ChatMessageService(
      repository,
      makeMemberRepository(makeMembership()),
      makeReadRepository({ createdAt: new Date(), id: "msg-1" }),
    );

    await expect(
      service.countUnread("campaign-1", authorUserId, "PLAYER"),
    ).resolves.toMatchObject({ count: 1, capped: false });
  });

  it("reports nothing unread when the reader is the only one talking", async () => {
    const repository = makeRepository();
    vi.mocked(repository.findByCampaignSince).mockResolvedValue({
      messages: [mine("a"), mine("b"), mine("c")],
      hasMore: false,
    });
    const service = new ChatMessageService(
      repository,
      makeMemberRepository(makeMembership()),
      makeReadRepository({ createdAt: new Date(), id: "msg-1" }),
    );

    await expect(
      service.countUnread("campaign-1", authorUserId, "PLAYER"),
    ).resolves.toMatchObject({ count: 0, capped: false });
  });

  // Same argument as the hidden-overflow case below: the cap is judged on
  // what is actually counted, not on how many rows came back.
  it("does not report capped when the overflow is all the reader's own", async () => {
    const repository = makeRepository();
    vi.mocked(repository.findByCampaignSince)
      .mockResolvedValueOnce({
        messages: [party("a"), ...Array.from({ length: 99 }, () => mine("x"))],
        hasMore: true,
      })
      .mockResolvedValueOnce({ messages: [], hasMore: false });
    const service = new ChatMessageService(
      repository,
      makeMemberRepository(makeMembership()),
      makeReadRepository({ createdAt: new Date(), id: "msg-1" }),
    );

    await expect(
      service.countUnread("campaign-1", authorUserId, "PLAYER"),
    ).resolves.toMatchObject({ count: 1, capped: false });
  });

  it("counts a Storyteller message for a Storyteller", async () => {
    const repository = makeRepository();
    vi.mocked(repository.findByCampaignSince).mockResolvedValue({
      messages: [hidden("secret")],
      hasMore: false,
    });
    const service = new ChatMessageService(
      repository,
      makeMemberRepository(makeMembership("STORYTELLER")),
      makeReadRepository({ createdAt: new Date(), id: "msg-1" }),
    );

    await expect(
      service.countUnread("campaign-1", authorUserId, "STORYTELLER"),
    ).resolves.toMatchObject({ count: 1, capped: false });
  });

  it("caps the count at 99", async () => {
    const repository = makeRepository();
    vi.mocked(repository.findByCampaignSince).mockResolvedValue({
      messages: Array.from({ length: 100 }, (_, i) => party(`m${i}`)),
      hasMore: true,
    });
    const service = new ChatMessageService(
      repository,
      makeMemberRepository(makeMembership()),
      makeReadRepository({ createdAt: new Date(), id: "msg-1" }),
    );

    await expect(
      service.countUnread("campaign-1", authorUserId, "PLAYER"),
    ).resolves.toMatchObject({ count: 99, capped: true });
  });

  // The regression: the old code fetched one page of 100 rows and filtered
  // afterwards, so a player whose latest traffic was mostly hidden saw 0 here
  // while three visible messages sat further along.
  it("keeps paging past a page of hidden messages to find visible ones", async () => {
    const repository = makeRepository();
    vi.mocked(repository.findByCampaignSince)
      .mockResolvedValueOnce({
        messages: Array.from({ length: 100 }, () => hidden("x")),
        hasMore: true,
      })
      .mockResolvedValueOnce({
        messages: [party("a"), party("b"), party("c")],
        hasMore: false,
      });
    const service = new ChatMessageService(
      repository,
      makeMemberRepository(makeMembership()),
      makeReadRepository({ createdAt: new Date(), id: "msg-1" }),
    );

    await expect(
      service.countUnread("campaign-1", authorUserId, "PLAYER"),
    ).resolves.toMatchObject({ count: 3, capped: false });
    expect(repository.findByCampaignSince).toHaveBeenCalledTimes(2);
  });

  it("keeps paging backwards from the newest message when nothing has been read", async () => {
    const repository = makeRepository();
    vi.mocked(repository.findByCampaignPage)
      .mockResolvedValueOnce({
        messages: Array.from({ length: 100 }, () => hidden("x")),
        hasMore: true,
      })
      .mockResolvedValueOnce({
        messages: [party("a"), party("b")],
        hasMore: false,
      });
    const service = new ChatMessageService(
      repository,
      makeMemberRepository(makeMembership()),
      makeReadRepository(null),
    );

    await expect(
      service.countUnread("campaign-1", authorUserId, "PLAYER"),
    ).resolves.toMatchObject({ count: 2, capped: false });
  });

  it("still reports 99+ when visible messages span several pages", async () => {
    const repository = makeRepository();
    vi.mocked(repository.findByCampaignSince)
      .mockResolvedValueOnce({
        messages: [
          ...Array.from({ length: 50 }, () => hidden("x")),
          ...Array.from({ length: 50 }, (_, i) => party(`a${i}`)),
        ],
        hasMore: true,
      })
      .mockResolvedValueOnce({
        messages: Array.from({ length: 60 }, (_, i) => party(`b${i}`)),
        hasMore: true,
      });
    const service = new ChatMessageService(
      repository,
      makeMemberRepository(makeMembership()),
      makeReadRepository({ createdAt: new Date(), id: "msg-1" }),
    );

    await expect(
      service.countUnread("campaign-1", authorUserId, "PLAYER"),
    ).resolves.toMatchObject({ count: 99, capped: true });
  });

  // `page.hasMore` on its own would over-report here: the overflow row is
  // hidden, so the viewer's real backlog is under the cap.
  it("does not report capped when the overflow is all hidden", async () => {
    const repository = makeRepository();
    vi.mocked(repository.findByCampaignSince)
      .mockResolvedValueOnce({
        messages: [
          party("a"),
          ...Array.from({ length: 99 }, () => hidden("x")),
        ],
        hasMore: true,
      })
      .mockResolvedValueOnce({ messages: [], hasMore: false });
    const service = new ChatMessageService(
      repository,
      makeMemberRepository(makeMembership()),
      makeReadRepository({ createdAt: new Date(), id: "msg-1" }),
    );

    await expect(
      service.countUnread("campaign-1", authorUserId, "PLAYER"),
    ).resolves.toMatchObject({ count: 1, capped: false });
  });

  // Every round comes back full of hidden rows with more beyond: the walk
  // runs out of budget having found only a few visible messages. Reporting
  // "3+" there would tell a Player a large hidden backlog exists.
  it("does not report capped when the round budget runs out on hidden rows", async () => {
    const repository = makeRepository();
    vi.mocked(repository.findByCampaignSince).mockResolvedValue({
      messages: [party("a"), ...Array.from({ length: 99 }, () => hidden("x"))],
      hasMore: true,
    });
    const service = new ChatMessageService(
      repository,
      makeMemberRepository(makeMembership()),
      makeReadRepository({ createdAt: new Date(), id: "msg-1" }),
    );

    const result = await service.countUnread(
      "campaign-1",
      authorUserId,
      "PLAYER",
    );

    expect(result.capped).toBe(false);
    expect(result.count).toBeLessThan(99);
  });
});

const otherUserId = "11112222-3333-4444-5555-666677778888";

function makeStoredMessage(
  visibility = ChatMessageVisibility.PARTY,
  recipientUserIds: string[] = [],
): ChatMessage {
  return ChatMessage.send({
    campaignId: "campaign-1",
    authorUserId,
    body: "the bolt is warm",
    visibility,
    recipientUserIds,
  });
}

/**
 * A service wired to find `stored` by id, with the caller holding `role`.
 *
 * `makeMembership` always answers for `authorUserId`, so a test that wants a
 * non-author caller overrides the membership's user id here rather than
 * threading a second factory through every case.
 */
function serviceFor(
  stored: ChatMessage | null,
  role: CampaignMember["Role"] = "PLAYER",
  callerUserId: string = authorUserId,
) {
  const repository = makeRepository();
  vi.mocked(repository.findById).mockResolvedValue(stored);

  const membership = CampaignMember.create({
    campaignId: "campaign-1",
    userId: { toString: () => callerUserId } as never,
    role,
  });

  return {
    repository,
    service: new ChatMessageService(
      repository,
      makeMemberRepository(membership),
      makeReadRepository(),
    ),
  };
}

describe("ChatMessageService.editMessage", () => {
  it("rewrites the author's own message and persists it", async () => {
    const stored = makeStoredMessage();
    const { service, repository } = serviceFor(stored);

    const updated = await service.editMessage({
      messageId: stored.Id.toString(),
      editorUserId: authorUserId,
      body: "the bolt is cold",
    });

    expect(updated.Body).toBe("the bolt is cold");
    expect(updated.EditedAt).toBeInstanceOf(Date);
    expect(repository.update).toHaveBeenCalledWith(stored);
  });

  // The edit read the message before a Storyteller's delete committed; the
  // conditional write found a tombstone and wrote nothing, and the author is
  // told rather than shown a success that the next reload contradicts.
  it("reports an edit that lost the race with a retraction", async () => {
    const stored = makeStoredMessage();
    const { service, repository } = serviceFor(stored);
    vi.mocked(repository.update).mockResolvedValue(false);

    await expect(
      service.editMessage({
        messageId: stored.Id.toString(),
        editorUserId: authorUserId,
        body: "the bolt is cold",
      }),
    ).rejects.toThrow("This message has been deleted.");
  });

  it("refuses an author who has since been demoted to Observer", async () => {
    // Observer is how a table mutes someone; editing an old message would
    // otherwise still push whatever they liked to everyone.
    const stored = makeStoredMessage();
    const { service, repository } = serviceFor(
      stored,
      "OBSERVER",
      authorUserId,
    );

    await expect(
      service.editMessage({
        messageId: stored.Id.toString(),
        editorUserId: authorUserId,
        body: "still talking",
      }),
    ).rejects.toThrow(/can't post to the chat/);
    expect(repository.update).not.toHaveBeenCalled();
  });

  it("refuses a Storyteller editing someone else's message", async () => {
    const stored = makeStoredMessage();
    const { service, repository } = serviceFor(
      stored,
      "STORYTELLER",
      otherUserId,
    );

    await expect(
      service.editMessage({
        messageId: stored.Id.toString(),
        editorUserId: otherUserId,
        body: "words in another mouth",
      }),
    ).rejects.toThrow(/only edit your own/i);
    expect(repository.update).not.toHaveBeenCalled();
  });

  // Reported as missing rather than forbidden: two different errors would
  // answer "does this id exist" for anyone willing to guess.
  it("reports an unreadable whisper as missing, not forbidden", async () => {
    const whisper = makeStoredMessage(ChatMessageVisibility.WHISPER, [
      "someone-else",
    ]);
    const { service } = serviceFor(whisper, "STORYTELLER", otherUserId);

    await expect(
      service.editMessage({
        messageId: whisper.Id.toString(),
        editorUserId: otherUserId,
        body: "nope",
      }),
    ).rejects.toThrow(/not found/i);
  });

  it("treats a message outside the API token's campaigns as missing", async () => {
    const stored = makeStoredMessage();
    const { service, repository } = serviceFor(stored);

    await expect(
      service.editMessage({
        messageId: stored.Id.toString(),
        editorUserId: authorUserId,
        body: "from another campaign's token",
        allowedCampaignIds: ["some-other-campaign"],
      }),
    ).rejects.toThrow(/not found/i);
    await expect(
      service.deleteMessage({
        messageId: stored.Id.toString(),
        actorUserId: authorUserId,
        allowedCampaignIds: ["some-other-campaign"],
      }),
    ).rejects.toThrow(/not found/i);
    expect(repository.update).not.toHaveBeenCalled();
  });

  it("accepts a token whose campaigns include the message's", async () => {
    const stored = makeStoredMessage();
    const { service } = serviceFor(stored);

    const updated = await service.editMessage({
      messageId: stored.Id.toString(),
      editorUserId: authorUserId,
      body: "in scope",
      allowedCampaignIds: [stored.CampaignId],
    });

    expect(updated.Body).toBe("in scope");
  });

  it("reports an id that does not exist the same way", async () => {
    const { service } = serviceFor(null);

    await expect(
      service.editMessage({
        messageId: "44444444-5555-6666-7777-888899990000",
        editorUserId: authorUserId,
        body: "nope",
      }),
    ).rejects.toThrow(/not found/i);
  });
});

describe("ChatMessageService.deleteMessage", () => {
  it("retracts the author's own message", async () => {
    const stored = makeStoredMessage();
    const { service, repository } = serviceFor(stored);

    const updated = await service.deleteMessage({
      messageId: stored.Id.toString(),
      actorUserId: authorUserId,
    });

    expect(updated.isDeleted()).toBe(true);
    expect(updated.Body).toBe("");
    expect(repository.update).toHaveBeenCalledWith(stored);
  });

  it("lets a Storyteller retract someone else's message", async () => {
    const stored = makeStoredMessage();
    const { service, repository } = serviceFor(
      stored,
      "STORYTELLER",
      otherUserId,
    );

    const updated = await service.deleteMessage({
      messageId: stored.Id.toString(),
      actorUserId: otherUserId,
    });

    expect(updated.isDeleted()).toBe(true);
    expect(repository.update).toHaveBeenCalled();
  });

  it("refuses another player", async () => {
    const stored = makeStoredMessage();
    const { service, repository } = serviceFor(stored, "PLAYER", otherUserId);

    await expect(
      service.deleteMessage({
        messageId: stored.Id.toString(),
        actorUserId: otherUserId,
      }),
    ).rejects.toThrow(/author or a Storyteller/i);
    expect(repository.update).not.toHaveBeenCalled();
  });

  // Idempotent for the caller, but the second write is skipped so a double
  // click does not push a second identical event to every connected client.
  it("skips the write when the message is already retracted", async () => {
    const stored = makeStoredMessage();
    stored.delete();
    const { service, repository } = serviceFor(stored);

    const updated = await service.deleteMessage({
      messageId: stored.Id.toString(),
      actorUserId: authorUserId,
    });

    expect(updated.isDeleted()).toBe(true);
    expect(repository.update).not.toHaveBeenCalled();
  });
});

describe("ChatMessageService.listCampaignRevisionsSince", () => {
  it("passes the timestamp through and clamps the limit", async () => {
    const { service, repository } = serviceFor(null);
    const since = new Date("2026-06-01T10:00:00.000Z");

    await service.listCampaignRevisionsSince("campaign-1", since, 5000);

    expect(repository.findByCampaignRevisedSince).toHaveBeenCalledWith(
      "campaign-1",
      since,
      100,
    );
  });
});
