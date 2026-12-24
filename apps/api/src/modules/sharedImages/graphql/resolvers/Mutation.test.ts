import { describe, expect, it, vi } from "vitest";
import { CampaignMember, ForbiddenError, User } from "@campaignos/domain";

import { Mutation } from "./Mutation";
import type { GraphQLContext } from "../../../../graphql/context";
import { RequestCache } from "../../../../graphql/requestCache";
import type { EntityService } from "../../../entities/application/EntityService";
import type { CampaignMemberService } from "../../../campaignMembers/application/CampaignMemberService";
import type { SharedImageService } from "../../application/SharedImageService";

const storyteller = User.create({
  email: "storyteller@example.com",
  password: "hashed-password-placeholder",
});
const player = User.create({
  email: "player@example.com",
  password: "hashed-password-placeholder",
});
const observer = User.create({
  email: "observer@example.com",
  password: "hashed-password-placeholder",
});

const storytellerMembership = CampaignMember.create({
  campaignId: "campaign-1",
  userId: storyteller.Id,
  role: "STORYTELLER",
});
const playerMembership = CampaignMember.create({
  campaignId: "campaign-1",
  userId: player.Id,
  role: "PLAYER",
});

const roster = [
  storytellerMembership,
  playerMembership,
  CampaignMember.create({
    campaignId: "campaign-1",
    userId: observer.Id,
    role: "OBSERVER",
  }),
];

const sharedImage = { id: "abc123", url: "/shared-images/signed.token" };

function makeSharedImageService(): SharedImageService {
  return {
    share: vi.fn().mockResolvedValue(sharedImage),
  } as unknown as SharedImageService;
}

function makeCampaignMemberService(): CampaignMemberService {
  return {
    getMembership: vi.fn(),
    listMembers: vi.fn().mockResolvedValue(roster),
  } as unknown as CampaignMemberService;
}

function makeContext(
  sharedImageService: SharedImageService,
  campaignMemberService: CampaignMemberService,
  currentUser: User | null,
  isScenario = false,
): GraphQLContext {
  return {
    sharedImageService,
    campaignMemberService,
    campaignService: {
      getCampaignById: vi.fn().mockResolvedValue({ IsScenario: isScenario }),
    },
    pubSub: { publish: vi.fn() },
    requestCache: new RequestCache(
      {} as unknown as EntityService,
      campaignMemberService,
    ),
    currentUser,
  } as unknown as GraphQLContext;
}

const input = {
  campaignId: "campaign-1",
  imagePath: "/uploads/entity-1/portrait.png",
  target: { allPlayers: true, userIds: [] },
};

describe("sharedImages Mutation.forceOpenImageWindow", () => {
  it("rejects with UNAUTHENTICATED when logged out", async () => {
    const sharedImageService = makeSharedImageService();
    const context = makeContext(
      sharedImageService,
      makeCampaignMemberService(),
      null,
    );

    await expect(
      Mutation.forceOpenImageWindow(undefined, { input }, context),
    ).rejects.toMatchObject({ extensions: { code: "UNAUTHENTICATED" } });
    expect(sharedImageService.share).not.toHaveBeenCalled();
    expect(context.pubSub.publish).not.toHaveBeenCalled();
  });

  it("rejects with FORBIDDEN for a Player, who lacks BROADCAST_TO_PLAYERS", async () => {
    const sharedImageService = makeSharedImageService();
    const campaignMemberService = makeCampaignMemberService();
    vi.mocked(campaignMemberService.getMembership).mockResolvedValue(
      playerMembership,
    );
    const context = makeContext(
      sharedImageService,
      campaignMemberService,
      player,
    );

    await expect(
      Mutation.forceOpenImageWindow(undefined, { input }, context),
    ).rejects.toMatchObject({ extensions: { code: "FORBIDDEN" } });
    expect(sharedImageService.share).not.toHaveBeenCalled();
    expect(context.pubSub.publish).not.toHaveBeenCalled();
  });

  it("rejects with FORBIDDEN in a scenario workspace, which has no players", async () => {
    const sharedImageService = makeSharedImageService();
    const campaignMemberService = makeCampaignMemberService();
    vi.mocked(campaignMemberService.getMembership).mockResolvedValue(
      storytellerMembership,
    );
    const context = makeContext(
      sharedImageService,
      campaignMemberService,
      storyteller,
      true,
    );

    await expect(
      Mutation.forceOpenImageWindow(undefined, { input }, context),
    ).rejects.toMatchObject({ extensions: { code: "FORBIDDEN" } });
    expect(sharedImageService.share).not.toHaveBeenCalled();
    expect(context.pubSub.publish).not.toHaveBeenCalled();
  });

  it("publishes the signed image to every player and observer", async () => {
    const sharedImageService = makeSharedImageService();
    const campaignMemberService = makeCampaignMemberService();
    vi.mocked(campaignMemberService.getMembership).mockResolvedValue(
      storytellerMembership,
    );
    const context = makeContext(
      sharedImageService,
      campaignMemberService,
      storyteller,
    );

    const result = await Mutation.forceOpenImageWindow(
      undefined,
      { input: { ...input, caption: "A face at the window" } },
      context,
    );

    expect(result).toBe(true);
    expect(sharedImageService.share).toHaveBeenCalledWith(
      "campaign-1",
      "/uploads/entity-1/portrait.png",
      // The sharer's own read of the file is checked by the service.
      { userId: storytellerMembership.UserId.toString(), role: "STORYTELLER" },
    );
    expect(context.pubSub.publish).toHaveBeenCalledWith(
      "imageWindowForceOpened",
      "campaign-1",
      {
        campaignId: "campaign-1",
        image: { ...sharedImage, caption: "A face at the window" },
        // The broadcaster is never an implicit recipient of their own push.
        targetUserIds: [player.Id.toString(), observer.Id.toString()],
      },
    );
  });

  it("targets one player when one is named", async () => {
    const campaignMemberService = makeCampaignMemberService();
    vi.mocked(campaignMemberService.getMembership).mockResolvedValue(
      storytellerMembership,
    );
    const context = makeContext(
      makeSharedImageService(),
      campaignMemberService,
      storyteller,
    );

    await Mutation.forceOpenImageWindow(
      undefined,
      {
        input: {
          ...input,
          target: { allPlayers: false, userIds: [player.Id.toString()] },
        },
      },
      context,
    );

    expect(context.pubSub.publish).toHaveBeenCalledWith(
      "imageWindowForceOpened",
      "campaign-1",
      expect.objectContaining({ targetUserIds: [player.Id.toString()] }),
    );
  });

  it.each([
    ["omitted", undefined],
    ["blank", "   "],
  ])("normalizes a %s caption to null", async (_label, caption) => {
    const campaignMemberService = makeCampaignMemberService();
    vi.mocked(campaignMemberService.getMembership).mockResolvedValue(
      storytellerMembership,
    );
    const context = makeContext(
      makeSharedImageService(),
      campaignMemberService,
      storyteller,
    );

    await Mutation.forceOpenImageWindow(
      undefined,
      { input: { ...input, caption } },
      context,
    );

    expect(context.pubSub.publish).toHaveBeenCalledWith(
      "imageWindowForceOpened",
      "campaign-1",
      expect.objectContaining({
        image: expect.objectContaining({ caption: null }),
      }),
    );
  });

  // Not a policy about wording. The Postgres pub/sub driver silently drops a
  // payload over NOTIFY's 8000-byte limit, so an unbounded caption would fail
  // as "it said Shown. and nothing happened".
  it("rejects a caption longer than the client's own limit, before any guard runs", async () => {
    const sharedImageService = makeSharedImageService();
    const campaignMemberService = makeCampaignMemberService();
    vi.mocked(campaignMemberService.getMembership).mockResolvedValue(
      storytellerMembership,
    );
    const context = makeContext(
      sharedImageService,
      campaignMemberService,
      storyteller,
    );

    await expect(
      Mutation.forceOpenImageWindow(
        undefined,
        { input: { ...input, caption: "x".repeat(121) } },
        context,
      ),
    ).rejects.toMatchObject({ extensions: { code: "BAD_USER_INPUT" } });
    expect(sharedImageService.share).not.toHaveBeenCalled();
    expect(context.pubSub.publish).not.toHaveBeenCalled();
  });

  // The roster read is the expensive half; a path that cannot be shared
  // should be refused before paying for it.
  it("publishes nothing, and never reads the roster, when the path is refused", async () => {
    const sharedImageService = makeSharedImageService();
    vi.mocked(sharedImageService.share).mockRejectedValue(
      new ForbiddenError("That image does not belong to this campaign."),
    );
    const campaignMemberService = makeCampaignMemberService();
    vi.mocked(campaignMemberService.getMembership).mockResolvedValue(
      storytellerMembership,
    );
    const context = makeContext(
      sharedImageService,
      campaignMemberService,
      storyteller,
    );

    await expect(
      Mutation.forceOpenImageWindow(undefined, { input }, context),
    ).rejects.toMatchObject({ extensions: { code: "FORBIDDEN" } });
    expect(campaignMemberService.listMembers).not.toHaveBeenCalled();
    expect(context.pubSub.publish).not.toHaveBeenCalled();
  });
});
