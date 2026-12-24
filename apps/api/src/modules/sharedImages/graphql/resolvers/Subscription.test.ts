import { describe, expect, it, vi } from "vitest";
import { createPubSub } from "graphql-yoga";
import { CampaignMember, User } from "@campaignos/domain";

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
    // this snapshot, so the context has to carry what that check reads.
    currentUserId: currentUser?.Id.toString() ?? null,
    tokenClaims: currentUser
      ? {
          sub: currentUser.Id.toString(),
          issuedAt: Math.floor(Date.now() / 1000),
        }
      : null,
    userRepository: { findById: vi.fn().mockResolvedValue(currentUser) },
    pubSub,
    subscriptionCleanups: new Set<() => void>(),
  } as unknown as GraphQLContext;
}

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

const image = {
  id: "abc123",
  url: "/shared-images/signed.token",
  caption: "A face at the window",
};

function payloadFor(userIds: string[], campaignId = "campaign-1") {
  return { campaignId, image, targetUserIds: userIds };
}

describe("sharedImages Subscription.imageWindowForceOpened", () => {
  it("rejects with UNAUTHENTICATED when logged out", async () => {
    const context = makeContext(makeCampaignMemberService(), null);

    await expect(
      Subscription.imageWindowForceOpened.subscribe(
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
      Subscription.imageWindowForceOpened.subscribe(
        undefined,
        { campaignId: "campaign-1" },
        context,
      ),
    ).rejects.toMatchObject({ extensions: { code: "FORBIDDEN" } });
  });

  it("delivers the published image to a targeted subscriber", async () => {
    const campaignMemberService = makeCampaignMemberService();
    vi.mocked(campaignMemberService.getMembership).mockResolvedValue(
      targetedPlayerMembership,
    );
    const context = makeContext(campaignMemberService, targetedPlayer);

    const source = await Subscription.imageWindowForceOpened.subscribe(
      undefined,
      { campaignId: "campaign-1" },
      context,
    );
    const iterator = source[Symbol.asyncIterator]();

    // Pull first so the listener is attached before we publish — the source is
    // a lazy async generator.
    const nextPromise = iterator.next();
    context.pubSub.publish(
      "imageWindowForceOpened",
      "campaign-1",
      payloadFor([targetedPlayer.Id.toString()]),
    );

    const { value, done } = await nextPromise;
    expect(done).toBe(false);
    expect(
      await Subscription.imageWindowForceOpened.resolve(
        value,
        undefined,
        context,
      ),
    ).toEqual(image);

    await iterator.return?.();
  });

  it("does not deliver to a campaign member who isn't in the target list", async () => {
    const campaignMemberService = makeCampaignMemberService();
    vi.mocked(campaignMemberService.getMembership).mockResolvedValue(
      otherPlayerMembership,
    );
    const context = makeContext(campaignMemberService, otherPlayer);

    const source = await Subscription.imageWindowForceOpened.subscribe(
      undefined,
      { campaignId: "campaign-1" },
      context,
    );
    const iterator = source[Symbol.asyncIterator]();

    let received = false;
    iterator.next().then(() => {
      received = true;
    });

    context.pubSub.publish(
      "imageWindowForceOpened",
      "campaign-1",
      payloadFor([targetedPlayer.Id.toString()]),
    );

    await Promise.resolve();
    await Promise.resolve();
    await Promise.resolve();

    expect(received).toBe(false);

    // Deliberately no iterator.return(): a never-resolving next() is in
    // flight, since nothing matching this subscriber was ever yielded.
  });

  // The connect-time guard ran hours ago. A member removed since must stop
  // receiving, and the drop has to be a null rather than a stream error —
  // which is why the SDL field is nullable.
  it("drops the payload for a subscriber whose membership has since been revoked", async () => {
    const campaignMemberService = makeCampaignMemberService();
    vi.mocked(campaignMemberService.getMembership).mockResolvedValue(null);
    const context = makeContext(campaignMemberService, targetedPlayer);

    expect(
      await Subscription.imageWindowForceOpened.resolve(
        payloadFor([targetedPlayer.Id.toString()]),
        undefined,
        context,
      ),
    ).toBe(null);
  });

  it("hands the subscriber the image alone, never the recipient list", async () => {
    const campaignMemberService = makeCampaignMemberService();
    vi.mocked(campaignMemberService.getMembership).mockResolvedValue(
      targetedPlayerMembership,
    );
    const context = makeContext(campaignMemberService, targetedPlayer);

    const resolved = await Subscription.imageWindowForceOpened.resolve(
      payloadFor([targetedPlayer.Id.toString(), otherPlayer.Id.toString()]),
      undefined,
      context,
    );

    expect(resolved).toEqual(image);
    expect(resolved).not.toHaveProperty("targetUserIds");
  });
});
