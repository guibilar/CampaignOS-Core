import { describe, expect, it, vi } from "vitest";
import {
  CampaignMember,
  ChatMessage,
  NotFoundError,
  User,
} from "@campaignos/domain";
import { Mutation } from "./Mutation";
import type { GraphQLContext } from "../../../../graphql/context";
import type { ChatMessageService } from "../../application/ChatMessageService";
import type { CampaignMemberService } from "../../../campaignMembers/application/CampaignMemberService";
import type { EntityService } from "../../../entities/application/EntityService";
import { RequestCache } from "../../../../graphql/requestCache";
import type { RateLimiter } from "../../../../graphql/rateLimit";
import {
  CHAT_MESSAGE_RATE_LIMIT,
  CHAT_MESSAGE_RATE_WINDOW_MS,
} from "../../../../config/env";

function makeChatMessageService(): ChatMessageService {
  return {
    sendMessage: vi.fn(),
    editMessage: vi.fn(),
    deleteMessage: vi.fn(),
    // Edit/delete look the message up to learn its campaign before guarding
    // it; by default it is a readable message in campaign-1.
    getReadableMessage: vi.fn().mockResolvedValue(
      ChatMessage.send({
        campaignId: "campaign-1",
        authorUserId: "author-1",
        body: "hello",
      }),
    ),
  } as unknown as ChatMessageService;
}

function makeCampaignMemberService(): CampaignMemberService {
  // Unconfigured, a lookup answers as a PLAYER member of the campaign, which
  // is what the edit/delete paths need; tests about refusals override it.
  return {
    getMembership: vi.fn().mockImplementation(async () =>
      CampaignMember.create({
        campaignId: "campaign-1",
        userId: authenticatedUser.Id,
        role: "PLAYER",
      }),
    ),
  } as unknown as CampaignMemberService;
}

/**
 * Allow-everything by default; the throttling test swaps in one that refuses.
 * `consume` is recorded so the bucket shape can be asserted — a bucket keyed
 * on the wrong value is a bucket that throttles nothing.
 */
function makeRateLimiter(allowed = true): RateLimiter {
  return {
    consume: vi
      .fn()
      .mockResolvedValue({ allowed, retryAfterMs: allowed ? 0 : 30_000 }),
  };
}

function makeContext(
  chatMessageService: ChatMessageService,
  campaignMemberService: CampaignMemberService,
  currentUser: User | null,
  rateLimiter: RateLimiter = makeRateLimiter(),
  isScenario = false,
  archived?: { query: string },
): GraphQLContext {
  return {
    ...(archived ? { params: { query: archived.query } } : {}),
    chatMessageService,
    campaignMemberService,
    rateLimiter,
    clientIp: "203.0.113.7",
    campaignService: {
      getCampaignById: vi.fn().mockResolvedValue({
        IsScenario: isScenario,
        ArchivedAt: archived ? new Date("2026-01-01T00:00:00Z") : null,
      }),
    },
    currentUser,
    pubSub: { publish: vi.fn() },
    requestCache: new RequestCache(
      {} as unknown as EntityService,
      campaignMemberService,
    ),
  } as unknown as GraphQLContext;
}

const authenticatedUser = User.create({
  email: "user@example.com",
  password: "hashed-password-placeholder",
});

function makeMembership(role: CampaignMember["Role"]) {
  return CampaignMember.create({
    campaignId: "campaign-1",
    userId: authenticatedUser.Id,
    role,
  });
}

const input = { campaignId: "campaign-1", body: "The door is unlocked." };

function makeSentMessage() {
  return ChatMessage.send({
    campaignId: "campaign-1",
    authorUserId: authenticatedUser.Id.toString(),
    body: input.body,
  });
}

describe("chat Mutation.sendChatMessage", () => {
  it("rejects with UNAUTHENTICATED when logged out", async () => {
    const context = makeContext(
      makeChatMessageService(),
      makeCampaignMemberService(),
      null,
    );

    await expect(
      Mutation.sendChatMessage(undefined, { input }, context),
    ).rejects.toMatchObject({ extensions: { code: "UNAUTHENTICATED" } });
  });

  it("rejects with FORBIDDEN when not a campaign member", async () => {
    const campaignMemberService = makeCampaignMemberService();
    vi.mocked(campaignMemberService.getMembership).mockResolvedValue(null);
    const context = makeContext(
      makeChatMessageService(),
      campaignMemberService,
      authenticatedUser,
    );

    await expect(
      Mutation.sendChatMessage(undefined, { input }, context),
    ).rejects.toMatchObject({ extensions: { code: "FORBIDDEN" } });
  });

  // An OBSERVER reads the table's chat but cannot post into it — the write
  // half of SEND_CHAT_MESSAGE, mirroring CREATE_DICE_ROLL.
  it("rejects with FORBIDDEN for an OBSERVER", async () => {
    const campaignMemberService = makeCampaignMemberService();
    vi.mocked(campaignMemberService.getMembership).mockResolvedValue(
      makeMembership("OBSERVER"),
    );
    const context = makeContext(
      makeChatMessageService(),
      campaignMemberService,
      authenticatedUser,
    );

    await expect(
      Mutation.sendChatMessage(undefined, { input }, context),
    ).rejects.toMatchObject({ extensions: { code: "FORBIDDEN" } });
  });

  it("rejects in a scenario workspace, which has no players to talk to", async () => {
    const campaignMemberService = makeCampaignMemberService();
    vi.mocked(campaignMemberService.getMembership).mockResolvedValue(
      makeMembership("OWNER"),
    );
    const context = makeContext(
      makeChatMessageService(),
      campaignMemberService,
      authenticatedUser,
      makeRateLimiter(),
      true,
    );

    await expect(
      Mutation.sendChatMessage(undefined, { input }, context),
    ).rejects.toMatchObject({ extensions: { code: "FORBIDDEN" } });
  });

  it.each(["OWNER", "STORYTELLER", "CO_STORYTELLER", "PLAYER"] as const)(
    "persists and publishes the message for a %s",
    async (role) => {
      const chatMessageService = makeChatMessageService();
      const campaignMemberService = makeCampaignMemberService();
      vi.mocked(campaignMemberService.getMembership).mockResolvedValue(
        makeMembership(role),
      );
      const message = makeSentMessage();
      vi.mocked(chatMessageService.sendMessage).mockResolvedValue(message);
      const context = makeContext(
        chatMessageService,
        campaignMemberService,
        authenticatedUser,
      );

      await expect(
        Mutation.sendChatMessage(undefined, { input }, context),
      ).resolves.toBe(message);

      expect(chatMessageService.sendMessage).toHaveBeenCalledWith({
        campaignId: "campaign-1",
        authorUserId: authenticatedUser.Id.toString(),
        body: input.body,
      });
      expect(context.pubSub.publish).toHaveBeenCalledWith(
        "campaignChatMessage",
        "campaign-1",
        { chatMessage: message },
      );
    },
  );

  it("throttles on both a user and an IP bucket", async () => {
    const chatMessageService = makeChatMessageService();
    const campaignMemberService = makeCampaignMemberService();
    vi.mocked(campaignMemberService.getMembership).mockResolvedValue(
      makeMembership("PLAYER"),
    );
    vi.mocked(chatMessageService.sendMessage).mockResolvedValue(
      makeSentMessage(),
    );
    const rateLimiter = makeRateLimiter();
    const context = makeContext(
      chatMessageService,
      campaignMemberService,
      authenticatedUser,
      rateLimiter,
    );

    await Mutation.sendChatMessage(undefined, { input }, context);

    expect(rateLimiter.consume).toHaveBeenCalledWith(
      `sendChatMessage:user:${authenticatedUser.Id.toString()}`,
      CHAT_MESSAGE_RATE_LIMIT,
      CHAT_MESSAGE_RATE_WINDOW_MS,
    );
    expect(rateLimiter.consume).toHaveBeenCalledWith(
      "sendChatMessage:ip:203.0.113.7",
      CHAT_MESSAGE_RATE_LIMIT,
      CHAT_MESSAGE_RATE_WINDOW_MS,
    );
  });

  it("rejects with TOO_MANY_REQUESTS once the bucket is spent, without publishing", async () => {
    const chatMessageService = makeChatMessageService();
    const campaignMemberService = makeCampaignMemberService();
    vi.mocked(campaignMemberService.getMembership).mockResolvedValue(
      makeMembership("PLAYER"),
    );
    const context = makeContext(
      chatMessageService,
      campaignMemberService,
      authenticatedUser,
      makeRateLimiter(false),
    );

    await expect(
      Mutation.sendChatMessage(undefined, { input }, context),
    ).rejects.toMatchObject({ extensions: { code: "TOO_MANY_REQUESTS" } });

    expect(chatMessageService.sendMessage).not.toHaveBeenCalled();
    expect(context.pubSub.publish).not.toHaveBeenCalled();
  });

  // Rate limiting must not be reachable by a non-member: otherwise an
  // outsider spends a member's budget by posting into a campaign he has no
  // part in.
  it("authorizes before spending the rate-limit budget", async () => {
    const campaignMemberService = makeCampaignMemberService();
    vi.mocked(campaignMemberService.getMembership).mockResolvedValue(null);
    const rateLimiter = makeRateLimiter();
    const context = makeContext(
      makeChatMessageService(),
      campaignMemberService,
      authenticatedUser,
      rateLimiter,
    );

    await expect(
      Mutation.sendChatMessage(undefined, { input }, context),
    ).rejects.toMatchObject({ extensions: { code: "FORBIDDEN" } });

    expect(rateLimiter.consume).not.toHaveBeenCalled();
  });
});

describe("chat Mutation.editChatMessage", () => {
  it("rejects with UNAUTHENTICATED when logged out", async () => {
    const context = makeContext(
      makeChatMessageService(),
      makeCampaignMemberService(),
      null,
    );

    await expect(
      Mutation.editChatMessage(
        undefined,
        { input: { messageId: "m-1", body: "fixed" } },
        context,
      ),
    ).rejects.toMatchObject({ extensions: { code: "UNAUTHENTICATED" } });
  });

  it("passes the edit through and publishes the updated message", async () => {
    const chatMessageService = makeChatMessageService();
    const message = makeSentMessage();
    message.edit("fixed");
    vi.mocked(chatMessageService.editMessage).mockResolvedValue(message);
    const context = makeContext(
      chatMessageService,
      makeCampaignMemberService(),
      authenticatedUser,
    );

    await expect(
      Mutation.editChatMessage(
        undefined,
        { input: { messageId: message.Id.toString(), body: "fixed" } },
        context,
      ),
    ).resolves.toBe(message);

    expect(chatMessageService.editMessage).toHaveBeenCalledWith({
      messageId: message.Id.toString(),
      editorUserId: authenticatedUser.Id.toString(),
      body: "fixed",
    });
    // The revision channel, not the append one — a client merging an edit as
    // an append would show the message twice.
    expect(context.pubSub.publish).toHaveBeenCalledWith(
      "campaignChatMessageChanged",
      "campaign-1",
      { chatMessage: message },
    );
  });

  // Edits share a ceiling with sends but not a bucket, so a burst of
  // corrections cannot spend the budget for actually talking.
  it("spends the revise bucket, not the send one", async () => {
    const chatMessageService = makeChatMessageService();
    const message = makeSentMessage();
    vi.mocked(chatMessageService.editMessage).mockResolvedValue(message);
    const rateLimiter = makeRateLimiter();
    const context = makeContext(
      chatMessageService,
      makeCampaignMemberService(),
      authenticatedUser,
      rateLimiter,
    );

    await Mutation.editChatMessage(
      undefined,
      { input: { messageId: message.Id.toString(), body: "fixed" } },
      context,
    );

    expect(rateLimiter.consume).toHaveBeenCalledWith(
      `reviseChatMessage:user:${authenticatedUser.Id.toString()}`,
      CHAT_MESSAGE_RATE_LIMIT,
      CHAT_MESSAGE_RATE_WINDOW_MS,
    );
  });

  it("does not publish when the service refuses the edit", async () => {
    const chatMessageService = makeChatMessageService();
    vi.mocked(chatMessageService.editMessage).mockRejectedValue(
      new Error("nope"),
    );
    const context = makeContext(
      chatMessageService,
      makeCampaignMemberService(),
      authenticatedUser,
    );

    await expect(
      Mutation.editChatMessage(
        undefined,
        { input: { messageId: "m-1", body: "fixed" } },
        context,
      ),
    ).rejects.toThrow();
    expect(context.pubSub.publish).not.toHaveBeenCalled();
  });
});

describe("chat Mutation.deleteChatMessage", () => {
  it("publishes the tombstone so every client converges", async () => {
    const chatMessageService = makeChatMessageService();
    const message = makeSentMessage();
    message.delete();
    vi.mocked(chatMessageService.deleteMessage).mockResolvedValue(message);
    const context = makeContext(
      chatMessageService,
      makeCampaignMemberService(),
      authenticatedUser,
    );

    await expect(
      Mutation.deleteChatMessage(
        undefined,
        { messageId: message.Id.toString() },
        context,
      ),
    ).resolves.toBe(message);

    expect(chatMessageService.deleteMessage).toHaveBeenCalledWith({
      messageId: message.Id.toString(),
      actorUserId: authenticatedUser.Id.toString(),
    });
    expect(context.pubSub.publish).toHaveBeenCalledWith(
      "campaignChatMessageChanged",
      "campaign-1",
      { chatMessage: message },
    );
  });

  it("rejects with UNAUTHENTICATED when logged out", async () => {
    const context = makeContext(
      makeChatMessageService(),
      makeCampaignMemberService(),
      null,
    );

    await expect(
      Mutation.deleteChatMessage(undefined, { messageId: "m-1" }, context),
    ).rejects.toMatchObject({ extensions: { code: "UNAUTHENTICATED" } });
  });
});

// editChatMessage/deleteChatMessage name no campaign, so the campaign guard has
// to run against the message's own campaign — otherwise the archived
// read-only rule (inside requireCampaignMember) never applied to them.
describe("chat edit/delete campaign guard", () => {
  const EDIT_DOC = `mutation { editChatMessage(input: { messageId: "m-1", body: "x" }) { id } }`;
  const DELETE_DOC = `mutation { deleteChatMessage(messageId: "m-1") { id } }`;

  it("refuses an edit in an archived campaign without editing or publishing", async () => {
    const chatMessageService = makeChatMessageService();
    const context = makeContext(
      chatMessageService,
      makeCampaignMemberService(),
      authenticatedUser,
      makeRateLimiter(),
      false,
      { query: EDIT_DOC },
    );

    await expect(
      Mutation.editChatMessage(
        undefined,
        { input: { messageId: "m-1", body: "x" } },
        context,
      ),
    ).rejects.toMatchObject({
      message: "This campaign is archived.",
      extensions: { code: "BAD_USER_INPUT" },
    });
    expect(chatMessageService.editMessage).not.toHaveBeenCalled();
    expect(context.pubSub.publish).not.toHaveBeenCalled();
  });

  it("refuses a delete in an archived campaign without deleting or publishing", async () => {
    const chatMessageService = makeChatMessageService();
    const context = makeContext(
      chatMessageService,
      makeCampaignMemberService(),
      authenticatedUser,
      makeRateLimiter(),
      false,
      { query: DELETE_DOC },
    );

    await expect(
      Mutation.deleteChatMessage(undefined, { messageId: "m-1" }, context),
    ).rejects.toMatchObject({
      message: "This campaign is archived.",
      extensions: { code: "BAD_USER_INPUT" },
    });
    expect(chatMessageService.deleteMessage).not.toHaveBeenCalled();
    expect(context.pubSub.publish).not.toHaveBeenCalled();
  });

  it("guards membership against the message's own campaign", async () => {
    const chatMessageService = makeChatMessageService();
    const message = makeSentMessage();
    vi.mocked(chatMessageService.editMessage).mockResolvedValue(message);
    const campaignMemberService = makeCampaignMemberService();
    const context = makeContext(
      chatMessageService,
      campaignMemberService,
      authenticatedUser,
      makeRateLimiter(),
      false,
      { query: EDIT_DOC },
    );
    // Not archived for this one.
    vi.mocked(context.campaignService.getCampaignById).mockResolvedValue({
      IsScenario: false,
      ArchivedAt: null,
    } as never);

    await Mutation.editChatMessage(
      undefined,
      { input: { messageId: "m-1", body: "x" } },
      context,
    );

    expect(chatMessageService.getReadableMessage).toHaveBeenCalledWith(
      "m-1",
      authenticatedUser.Id.toString(),
      undefined,
    );
    expect(campaignMemberService.getMembership).toHaveBeenCalledWith(
      "campaign-1",
      authenticatedUser.Id.toString(),
    );
    expect(chatMessageService.editMessage).toHaveBeenCalled();
  });

  it("answers NOT_FOUND for a message the caller cannot read, before any campaign guard", async () => {
    for (const run of [
      (context: GraphQLContext) =>
        Mutation.editChatMessage(
          undefined,
          { input: { messageId: "m-hidden", body: "x" } },
          context,
        ),
      (context: GraphQLContext) =>
        Mutation.deleteChatMessage(
          undefined,
          { messageId: "m-hidden" },
          context,
        ),
    ]) {
      const chatMessageService = makeChatMessageService();
      vi.mocked(chatMessageService.getReadableMessage).mockRejectedValue(
        new NotFoundError("Chat message not found."),
      );
      const campaignMemberService = makeCampaignMemberService();
      const context = makeContext(
        chatMessageService,
        campaignMemberService,
        authenticatedUser,
        makeRateLimiter(),
        false,
        { query: EDIT_DOC },
      );

      await expect(run(context)).rejects.toMatchObject({
        extensions: { code: "NOT_FOUND" },
      });
      expect(campaignMemberService.getMembership).not.toHaveBeenCalled();
      expect(chatMessageService.editMessage).not.toHaveBeenCalled();
      expect(chatMessageService.deleteMessage).not.toHaveBeenCalled();
    }
  });
});
