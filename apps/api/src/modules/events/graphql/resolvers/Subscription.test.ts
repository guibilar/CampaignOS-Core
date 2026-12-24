import { describe, expect, it, vi } from "vitest";
import { createPubSub } from "graphql-yoga";
import {
  CampaignMember,
  Event,
  EventVisibility,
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

function makeContext(
  campaignMemberService: CampaignMemberService,
  currentUser: User | null,
  pubSub = createPubSub<PubSubChannels>(),
): GraphQLContext {
  return {
    campaignMemberService,
    requestCache: new RequestCache(
      {} as unknown as EntityService,
      campaignMemberService,
    ),
    currentUser,
    // The subscription re-derives membership per event rather than trusting
    // this snapshot, so the context has to carry what that check reads: the
    // claims to compare against sessionsValidFrom, and a repository that
    // still returns the user.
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
  } as GraphQLContext;
}

const loggedOutUser = null;

const targetedPlayer = User.create({
  email: "targeted-player@example.com",
  password: "hashed-password-placeholder",
});
const otherPlayer = User.create({
  email: "other-player@example.com",
  password: "hashed-password-placeholder",
});

const targetedPlayerMembership = CampaignMember.create({
  campaignId: "campaign-1",
  userId: targetedPlayer.Id,
  role: "PLAYER",
});
const otherPlayerMembership = CampaignMember.create({
  campaignId: "campaign-1",
  userId: otherPlayer.Id,
  role: "PLAYER",
});

// PUBLIC because that is what the mutation guarantees before it publishes —
// the whole point of publish-then-push. The STORYTELLER case below is the
// payload this channel is supposed to refuse, not the one it carries.
const revealedEvent = Event.create({
  campaignId: "campaign-1",
  title: "The Baron's offer",
  occurredAt: "Day 3",
  sortOrder: 1,
  visibility: EventVisibility.PUBLIC,
});

const hiddenEvent = Event.create({
  campaignId: "campaign-1",
  title: "The Baron's real plan",
  occurredAt: "Day 3",
  sortOrder: 2,
  visibility: EventVisibility.STORYTELLER,
});

describe("events Subscription.eventWindowForceOpened", () => {
  it("rejects with UNAUTHENTICATED when logged out", async () => {
    const campaignMemberService = makeCampaignMemberService();
    const context = makeContext(campaignMemberService, loggedOutUser);

    await expect(
      Subscription.eventWindowForceOpened.subscribe(
        undefined,
        { campaignId: "campaign-1" },
        context,
      ),
    ).rejects.toMatchObject({ extensions: { code: "UNAUTHENTICATED" } });
  });

  it("rejects with FORBIDDEN when not a member of the campaign", async () => {
    const campaignMemberService = makeCampaignMemberService();
    vi.mocked(campaignMemberService.getMembership).mockResolvedValue(null);
    const context = makeContext(campaignMemberService, targetedPlayer);

    await expect(
      Subscription.eventWindowForceOpened.subscribe(
        undefined,
        { campaignId: "campaign-1" },
        context,
      ),
    ).rejects.toMatchObject({ extensions: { code: "FORBIDDEN" } });
  });

  it("delivers the published event to a targeted subscriber", async () => {
    const campaignMemberService = makeCampaignMemberService();
    vi.mocked(campaignMemberService.getMembership).mockResolvedValue(
      targetedPlayerMembership,
    );
    const context = makeContext(campaignMemberService, targetedPlayer);

    const source = await Subscription.eventWindowForceOpened.subscribe(
      undefined,
      { campaignId: "campaign-1" },
      context,
    );
    const iterator = source[Symbol.asyncIterator]();

    // Start pulling first so the underlying event listener is attached before
    // we publish — the source is a lazy async generator, so nothing
    // subscribes to the pub/sub topic until it's actually pulled.
    const nextPromise = iterator.next();
    context.pubSub.publish("eventWindowForceOpened", "campaign-1", {
      event: revealedEvent,
      targetUserIds: [targetedPlayer.Id.toString()],
    });

    const { value, done } = await nextPromise;
    expect(done).toBe(false);
    expect(value).toBe(revealedEvent);

    await iterator.return?.();
  });

  it("does not deliver to a campaign member who isn't in the target list", async () => {
    const campaignMemberService = makeCampaignMemberService();
    vi.mocked(campaignMemberService.getMembership).mockResolvedValue(
      otherPlayerMembership,
    );
    const context = makeContext(campaignMemberService, otherPlayer);

    const source = await Subscription.eventWindowForceOpened.subscribe(
      undefined,
      { campaignId: "campaign-1" },
      context,
    );
    const iterator = source[Symbol.asyncIterator]();

    let received = false;
    iterator.next().then(() => {
      received = true;
    });

    // Published for campaign-1, but targeted only at `targetedPlayer` — the
    // subscribing user here is `otherPlayer`. Note the difference from the
    // entity channel: otherPlayer *may* read this event (it is PUBLIC by
    // construction), they simply shouldn't have a window thrown open at them.
    context.pubSub.publish("eventWindowForceOpened", "campaign-1", {
      event: revealedEvent,
      targetUserIds: [targetedPlayer.Id.toString()],
    });

    // Flush pending microtasks so a wrongly-delivered event would have had a
    // chance to settle `received`.
    await Promise.resolve();
    await Promise.resolve();
    await Promise.resolve();

    expect(received).toBe(false);

    // Note: we deliberately don't call iterator.return() here — there's an
    // outstanding, never-resolving next() call in flight since nothing
    // matching this subscriber was ever yielded. Nothing leaks; the test
    // process tears down the iterator along with everything else.
  });

  it("does not deliver payloads published for a different campaign", async () => {
    const campaignMemberService = makeCampaignMemberService();
    vi.mocked(campaignMemberService.getMembership).mockResolvedValue(
      targetedPlayerMembership,
    );
    const context = makeContext(campaignMemberService, targetedPlayer);

    const source = await Subscription.eventWindowForceOpened.subscribe(
      undefined,
      { campaignId: "campaign-1" },
      context,
    );
    const iterator = source[Symbol.asyncIterator]();

    let received = false;
    iterator.next().then(() => {
      received = true;
    });

    context.pubSub.publish("eventWindowForceOpened", "campaign-2", {
      event: revealedEvent,
      targetUserIds: [targetedPlayer.Id.toString()],
    });

    await Promise.resolve();
    await Promise.resolve();
    await Promise.resolve();

    expect(received).toBe(false);
  });

  it("resolve passes a PUBLIC event through unchanged", async () => {
    const campaignMemberService = makeCampaignMemberService();
    vi.mocked(campaignMemberService.getMembership).mockResolvedValue(
      targetedPlayerMembership,
    );
    const context = makeContext(campaignMemberService, targetedPlayer);

    await expect(
      Subscription.eventWindowForceOpened.resolve(
        revealedEvent,
        undefined,
        context,
      ),
    ).resolves.toBe(revealedEvent);
  });

  it("drops the event once the subscriber is no longer a member", async () => {
    const campaignMemberService = makeCampaignMemberService();
    vi.mocked(campaignMemberService.getMembership).mockResolvedValue(null);
    const context = makeContext(campaignMemberService, targetedPlayer);

    await expect(
      Subscription.eventWindowForceOpened.resolve(
        revealedEvent,
        undefined,
        context,
      ),
    ).resolves.toBeNull();
  });

  // The assertion with no counterpart in the entity suite, and the reason it
  // exists. entities/Subscription.test.ts asserts the *opposite* — that a
  // PRIVATE entity reaches a targeted Player, because that channel is a
  // deliberate visibility bypass. This channel is not one: the mutation
  // persists PUBLIC before publishing, so a STORYTELLER payload can only mean
  // that ordering was broken, and it must not be delivered.
  it("drops a STORYTELLER-visibility payload delivered to a Player", async () => {
    const campaignMemberService = makeCampaignMemberService();
    vi.mocked(campaignMemberService.getMembership).mockResolvedValue(
      targetedPlayerMembership,
    );
    const context = makeContext(campaignMemberService, targetedPlayer);

    await expect(
      Subscription.eventWindowForceOpened.resolve(
        hiddenEvent,
        undefined,
        context,
      ),
    ).resolves.toBeNull();
  });
});
