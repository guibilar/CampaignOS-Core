import { describe, expect, it, vi } from "vitest";
import { createPubSub } from "graphql-yoga";
import {
  CampaignMember,
  ChatMessage,
  ChatMessageVisibility,
  User,
} from "@campaignos/domain";
import { Subscription } from "./Subscription";
import type { GraphQLContext } from "../../../../graphql/context";
import { RequestCache } from "../../../../graphql/requestCache";
import type { PubSubChannels } from "../../../../graphql/pubsub";
import type { CampaignMemberService } from "../../../campaignMembers/application/CampaignMemberService";
import type { EntityService } from "../../../entities/application/EntityService";

function makeCampaignMemberService(): CampaignMemberService {
  return { getMembership: vi.fn() } as unknown as CampaignMemberService;
}

function makeEntityService(): EntityService {
  return {
    listEntities: vi.fn().mockResolvedValue([]),
    findEntity: vi.fn().mockResolvedValue(null),
  } as unknown as EntityService;
}

function makeContext(
  campaignMemberService: CampaignMemberService,
  currentUser: User | null,
  pubSub = createPubSub<PubSubChannels>(),
): GraphQLContext {
  const entityService = makeEntityService();

  return {
    campaignMemberService,
    entityService,
    requestCache: new RequestCache(entityService, campaignMemberService),
    createRequestCache: () =>
      new RequestCache(entityService, campaignMemberService),
    currentUser,
    // The per-event guard re-reads these rather than trusting the snapshot
    // above, so the context has to carry what it looks at: the claims to
    // compare against sessionsValidFrom, and a repository that still returns
    // the user.
    currentUserId: currentUser?.Id.toString() ?? null,
    tokenClaims: currentUser
      ? {
          sub: currentUser.Id.toString(),
          issuedAt: Math.floor(Date.now() / 1000),
        }
      : null,
    userRepository: {
      findById: vi.fn().mockResolvedValue(currentUser),
    },
    pubSub,
    subscriptionCleanups: new Set<() => void>(),
  } as unknown as GraphQLContext;
}

const player = User.create({
  email: "player@example.com",
  password: "hashed-password-placeholder",
});

const playerMembership = CampaignMember.create({
  campaignId: "campaign-1",
  userId: player.Id,
  role: "PLAYER",
});

const storytellerMembership = CampaignMember.create({
  campaignId: "campaign-1",
  userId: player.Id,
  role: "STORYTELLER",
});

function makeMessage(campaignId = "campaign-1"): ChatMessage {
  return ChatMessage.send({
    campaignId,
    authorUserId: "author-1",
    body: "The door is unlocked.",
  });
}

function makeStorytellerMessage(): ChatMessage {
  return ChatMessage.send({
    campaignId: "campaign-1",
    authorUserId: "author-1",
    body: "The cult meets at midnight; don't tell them yet.",
    visibility: ChatMessageVisibility.STORYTELLER,
  });
}

function makeWhisper(...recipientUserIds: string[]): ChatMessage {
  return ChatMessage.send({
    campaignId: "campaign-1",
    authorUserId: "author-1",
    body: "Meet me behind the chapel.",
    visibility: ChatMessageVisibility.WHISPER,
    recipientUserIds,
  });
}

describe("chat Subscription.campaignChatMessage.subscribe", () => {
  it("rejects with UNAUTHENTICATED when logged out", async () => {
    const context = makeContext(makeCampaignMemberService(), null);

    await expect(
      Subscription.campaignChatMessage.subscribe(
        undefined,
        { campaignId: "campaign-1" },
        context,
      ),
    ).rejects.toMatchObject({ extensions: { code: "UNAUTHENTICATED" } });
  });

  it("rejects with FORBIDDEN when not a campaign member", async () => {
    const campaignMemberService = makeCampaignMemberService();
    vi.mocked(campaignMemberService.getMembership).mockResolvedValue(null);
    const context = makeContext(campaignMemberService, player);

    await expect(
      Subscription.campaignChatMessage.subscribe(
        undefined,
        { campaignId: "campaign-1" },
        context,
      ),
    ).rejects.toMatchObject({ extensions: { code: "FORBIDDEN" } });
  });

  it("delivers a message published to the subscribed campaign", async () => {
    const campaignMemberService = makeCampaignMemberService();
    vi.mocked(campaignMemberService.getMembership).mockResolvedValue(
      playerMembership,
    );
    const context = makeContext(campaignMemberService, player);

    const source = await Subscription.campaignChatMessage.subscribe(
      undefined,
      { campaignId: "campaign-1" },
      context,
    );
    const iterator = source[Symbol.asyncIterator]();

    const nextPromise = iterator.next();
    const message = makeMessage();
    context.pubSub.publish("campaignChatMessage", "campaign-1", {
      chatMessage: message,
    });

    const { value, done } = await nextPromise;
    expect(done).toBe(false);
    await expect(
      Subscription.campaignChatMessage.resolve(value, undefined, context),
    ).resolves.toBe(message);

    await iterator.return?.();
  });

  it("does not deliver a message published to a different campaign", async () => {
    const campaignMemberService = makeCampaignMemberService();
    vi.mocked(campaignMemberService.getMembership).mockResolvedValue(
      playerMembership,
    );
    const context = makeContext(campaignMemberService, player);

    const source = await Subscription.campaignChatMessage.subscribe(
      undefined,
      { campaignId: "campaign-1" },
      context,
    );
    const iterator = source[Symbol.asyncIterator]();

    // Raced against a timer rather than awaited: a correct implementation
    // never settles this `next()`, so awaiting it directly would hang the
    // test rather than fail it. `return()` below settles it as done.
    const idle = Symbol("idle");
    // Never awaited on its own: a correct implementation leaves this pending
    // forever, and the `.catch` only keeps the teardown below from surfacing
    // as an unhandled rejection.
    const next = iterator.next();
    next.catch(() => {});
    const outcome = Promise.race([
      next,
      new Promise((resolve) => setTimeout(() => resolve(idle), 20)),
    ]);

    context.pubSub.publish("campaignChatMessage", "campaign-2", {
      chatMessage: makeMessage("campaign-2"),
    });

    expect(await outcome).toBe(idle);

    void iterator.return?.();
  });
});

describe("chat Subscription.campaignChatMessage.resolve", () => {
  it("delivers the message to a current member", async () => {
    const campaignMemberService = makeCampaignMemberService();
    vi.mocked(campaignMemberService.getMembership).mockResolvedValue(
      playerMembership,
    );
    const context = makeContext(campaignMemberService, player);
    const message = makeMessage();

    await expect(
      Subscription.campaignChatMessage.resolve(
        { chatMessage: message },
        undefined,
        context,
      ),
    ).resolves.toBe(message);
  });

  // The reason this resolver exists at all: `subscribe` ran once against a
  // connect-time snapshot, so removal mid-stream is invisible to it.
  it("drops the event once the subscriber is no longer a member", async () => {
    const campaignMemberService = makeCampaignMemberService();
    vi.mocked(campaignMemberService.getMembership).mockResolvedValue(null);
    const context = makeContext(campaignMemberService, player);

    await expect(
      Subscription.campaignChatMessage.resolve(
        { chatMessage: makeMessage() },
        undefined,
        context,
      ),
    ).resolves.toBeNull();
  });

  it("drops the event once the subscriber's account is gone", async () => {
    const campaignMemberService = makeCampaignMemberService();
    vi.mocked(campaignMemberService.getMembership).mockResolvedValue(
      playerMembership,
    );
    const context = makeContext(campaignMemberService, player);
    vi.mocked(context.userRepository.findById).mockResolvedValue(null);

    await expect(
      Subscription.campaignChatMessage.resolve(
        { chatMessage: makeMessage() },
        undefined,
        context,
      ),
    ).resolves.toBeNull();
  });

  it("drops the event when the subscriber is logged out", async () => {
    const context = makeContext(makeCampaignMemberService(), null);

    await expect(
      Subscription.campaignChatMessage.resolve(
        { chatMessage: makeMessage() },
        undefined,
        context,
      ),
    ).resolves.toBeNull();
  });
});

/**
 * The leak tests. Delivery is scoped only to the campaign, so every level
 * beyond PARTY is enforced here and nowhere else on this path — a mistake in
 * this resolver puts a Storyteller's plot on a player's screen in real time.
 */
describe("chat Subscription.campaignChatMessage.resolve — visibility", () => {
  function contextFor(membership: CampaignMember) {
    const campaignMemberService = makeCampaignMemberService();
    vi.mocked(campaignMemberService.getMembership).mockResolvedValue(
      membership,
    );
    return makeContext(campaignMemberService, player);
  }

  it("drops a STORYTELLER message for a PLAYER", async () => {
    await expect(
      Subscription.campaignChatMessage.resolve(
        { chatMessage: makeStorytellerMessage() },
        undefined,
        contextFor(playerMembership),
      ),
    ).resolves.toBeNull();
  });

  it("delivers a STORYTELLER message to a Storyteller", async () => {
    const message = makeStorytellerMessage();

    await expect(
      Subscription.campaignChatMessage.resolve(
        { chatMessage: message },
        undefined,
        contextFor(storytellerMembership),
      ),
    ).resolves.toBe(message);
  });

  it("drops a whisper addressed to someone else", async () => {
    await expect(
      Subscription.campaignChatMessage.resolve(
        { chatMessage: makeWhisper("somebody-else") },
        undefined,
        contextFor(playerMembership),
      ),
    ).resolves.toBeNull();
  });

  it("delivers a whisper to its recipient", async () => {
    const message = makeWhisper(player.Id.toString());

    await expect(
      Subscription.campaignChatMessage.resolve(
        { chatMessage: message },
        undefined,
        contextFor(playerMembership),
      ),
    ).resolves.toBe(message);
  });

  // A Storyteller-tier role gets no override on a whisper between players.
  it("drops a whisper from a Storyteller who is not a recipient", async () => {
    await expect(
      Subscription.campaignChatMessage.resolve(
        { chatMessage: makeWhisper("somebody-else") },
        undefined,
        contextFor(storytellerMembership),
      ),
    ).resolves.toBeNull();
  });
});

describe("chat Subscription.campaignChatMessageChanged", () => {
  it("rejects with FORBIDDEN when not a campaign member", async () => {
    const campaignMemberService = makeCampaignMemberService();
    vi.mocked(campaignMemberService.getMembership).mockResolvedValue(null);
    const context = makeContext(campaignMemberService, player);

    await expect(
      Subscription.campaignChatMessageChanged.subscribe(
        undefined,
        { campaignId: "campaign-1" },
        context,
      ),
    ).rejects.toMatchObject({ extensions: { code: "FORBIDDEN" } });
  });

  it("delivers a retraction of a party message to a player", async () => {
    const campaignMemberService = makeCampaignMemberService();
    vi.mocked(campaignMemberService.getMembership).mockResolvedValue(
      playerMembership,
    );
    const context = makeContext(campaignMemberService, player);
    const message = makeMessage();
    message.delete();

    await expect(
      Subscription.campaignChatMessageChanged.resolve(
        { chatMessage: message },
        undefined,
        context,
      ),
    ).resolves.toBe(message);
  });

  /**
   * The reason this channel is filtered at all. An unfiltered retraction event
   * names a message id and a campaign to everyone watching — including the
   * people the whisper was hidden from — which is enough to learn that a
   * private exchange happened and roughly when. The tombstone keeps its
   * recipients precisely so this check still has something to decide on.
   */
  it("drops a whisper's retraction for someone it was never addressed to", async () => {
    const campaignMemberService = makeCampaignMemberService();
    vi.mocked(campaignMemberService.getMembership).mockResolvedValue(
      playerMembership,
    );
    const context = makeContext(campaignMemberService, player);
    const whisper = makeWhisper("someone-else");
    whisper.delete();

    await expect(
      Subscription.campaignChatMessageChanged.resolve(
        { chatMessage: whisper },
        undefined,
        context,
      ),
    ).resolves.toBeNull();
  });

  // Not even for the Storyteller tier, which cannot read others' whispers and
  // so must not be told when one is withdrawn.
  it("drops it for a Storyteller too", async () => {
    const campaignMemberService = makeCampaignMemberService();
    vi.mocked(campaignMemberService.getMembership).mockResolvedValue(
      storytellerMembership,
    );
    const context = makeContext(campaignMemberService, player);
    const whisper = makeWhisper("someone-else");
    whisper.delete();

    await expect(
      Subscription.campaignChatMessageChanged.resolve(
        { chatMessage: whisper },
        undefined,
        context,
      ),
    ).resolves.toBeNull();
  });

  it("drops every event for a member removed since the stream opened", async () => {
    const campaignMemberService = makeCampaignMemberService();
    vi.mocked(campaignMemberService.getMembership).mockResolvedValue(null);
    const context = makeContext(campaignMemberService, player);
    const message = makeMessage();
    message.edit("corrected");

    await expect(
      Subscription.campaignChatMessageChanged.resolve(
        { chatMessage: message },
        undefined,
        context,
      ),
    ).resolves.toBeNull();
  });
});
