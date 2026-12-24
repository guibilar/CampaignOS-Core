import { describe, expect, it, vi } from "vitest";
import { createPubSub } from "graphql-yoga";
import {
  CampaignMember,
  Entity,
  EntityCategory,
  EntityVisibility,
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
    // The subscription re-derives the session per event rather than
    // trusting this snapshot, so the context has to carry what that check
    // reads: the claims to compare against sessionsValidFrom, and a
    // repository that still returns the user.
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

const secretEntity = Entity.create({
  campaignId: "campaign-1",
  type: "npc",
  category: EntityCategory.CHARACTER,
  name: "Secret Villain",
  visibility: EntityVisibility.PRIVATE,
});

describe("entities Subscription.entityWindowForceOpened", () => {
  it("rejects with UNAUTHENTICATED when logged out", async () => {
    const campaignMemberService = makeCampaignMemberService();
    const context = makeContext(campaignMemberService, loggedOutUser);

    await expect(
      Subscription.entityWindowForceOpened.subscribe(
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
      Subscription.entityWindowForceOpened.subscribe(
        undefined,
        { campaignId: "campaign-1" },
        context,
      ),
    ).rejects.toMatchObject({ extensions: { code: "FORBIDDEN" } });
  });

  it("delivers the published entity to a targeted subscriber, including a PRIVATE-visibility entity", async () => {
    const campaignMemberService = makeCampaignMemberService();
    vi.mocked(campaignMemberService.getMembership).mockResolvedValue(
      targetedPlayerMembership,
    );
    const context = makeContext(campaignMemberService, targetedPlayer);

    const source = await Subscription.entityWindowForceOpened.subscribe(
      undefined,
      { campaignId: "campaign-1" },
      context,
    );
    const iterator = source[Symbol.asyncIterator]();

    // Start pulling first so the underlying event listener is attached
    // before we publish — the source is a lazy async generator, so nothing
    // subscribes to the pub/sub topic until it's actually pulled.
    const nextPromise = iterator.next();
    context.pubSub.publish("entityWindowForceOpened", "campaign-1", {
      entity: secretEntity,
      targetUserIds: [targetedPlayer.Id.toString()],
    });

    const { value, done } = await nextPromise;
    expect(done).toBe(false);
    // The resolved entity is delivered as-is — including its PRIVATE
    // visibility — proving the mutation's deliberate bypass actually
    // reaches a targeted subscriber rather than being silently dropped.
    const resolved = await Subscription.entityWindowForceOpened.resolve(
      value,
      undefined,
      context,
    );
    expect(resolved).toBe(secretEntity);
    expect(resolved?.Visibility).toBe(EntityVisibility.PRIVATE);

    await iterator.return?.();
  });

  it("does not deliver to a campaign member who isn't in the target list", async () => {
    const campaignMemberService = makeCampaignMemberService();
    vi.mocked(campaignMemberService.getMembership).mockResolvedValue(
      otherPlayerMembership,
    );
    const context = makeContext(campaignMemberService, otherPlayer);

    const source = await Subscription.entityWindowForceOpened.subscribe(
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
    // subscribing user here is `otherPlayer`.
    context.pubSub.publish("entityWindowForceOpened", "campaign-1", {
      entity: secretEntity,
      targetUserIds: [targetedPlayer.Id.toString()],
    });

    // Flush pending microtasks so a wrongly-delivered event would have had
    // a chance to settle `received`.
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

    const source = await Subscription.entityWindowForceOpened.subscribe(
      undefined,
      { campaignId: "campaign-1" },
      context,
    );
    const iterator = source[Symbol.asyncIterator]();

    let received = false;
    iterator.next().then(() => {
      received = true;
    });

    context.pubSub.publish("entityWindowForceOpened", "campaign-2", {
      entity: secretEntity,
      targetUserIds: [targetedPlayer.Id.toString()],
    });

    await Promise.resolve();
    await Promise.resolve();
    await Promise.resolve();

    expect(received).toBe(false);
  });

  it("resolve passes the entity through unchanged", async () => {
    const campaignMemberService = makeCampaignMemberService();
    vi.mocked(campaignMemberService.getMembership).mockResolvedValue(
      targetedPlayerMembership,
    );
    const context = makeContext(campaignMemberService, targetedPlayer);

    await expect(
      Subscription.entityWindowForceOpened.resolve(
        secretEntity,
        undefined,
        context,
      ),
    ).resolves.toBe(secretEntity);
  });

  // This channel carries entity data that deliberately bypasses the
  // visibility filter, so a subscriber who has since been removed from the
  // campaign continuing to receive it is the worst case of connect-time
  // authorization going stale.
  it("drops the entity once the subscriber is no longer a member", async () => {
    const campaignMemberService = makeCampaignMemberService();
    vi.mocked(campaignMemberService.getMembership).mockResolvedValue(null);
    const context = makeContext(campaignMemberService, targetedPlayer);

    await expect(
      Subscription.entityWindowForceOpened.resolve(
        secretEntity,
        undefined,
        context,
      ),
    ).resolves.toBeNull();
  });
});
