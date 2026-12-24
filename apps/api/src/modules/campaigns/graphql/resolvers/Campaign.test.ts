import { describe, expect, it, vi } from "vitest";
import {
  Campaign as DomainCampaign,
  CampaignMember,
  User,
} from "@campaignos/domain";
import { Campaign } from "./Campaign";
import type { GraphQLContext } from "../../../../graphql/context";
import { RequestCache } from "../../../../graphql/requestCache";
import type { CampaignMemberService } from "../../../campaignMembers/application/CampaignMemberService";
import type { EntityService } from "../../../entities/application/EntityService";
import type { SessionService } from "../../../sessions/application/SessionService";

function makeSessionService(): SessionService {
  return {
    listSessions: vi.fn(),
    findLatestViewableSessionDate: vi.fn().mockResolvedValue(null),
  } as unknown as SessionService;
}

function makeCampaignMemberService(): CampaignMemberService {
  return { getMembership: vi.fn() } as unknown as CampaignMemberService;
}

function makeContext(
  sessionService: SessionService,
  campaignMemberService: CampaignMemberService,
  currentUser: User | null,
): GraphQLContext {
  return {
    sessionService,
    campaignMemberService,
    requestCache: new RequestCache(
      {} as unknown as EntityService,
      campaignMemberService,
    ),
    currentUser,
  } as GraphQLContext;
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

const campaign = DomainCampaign.create({
  name: "Masks",
  ownerId: player.Id.toString(),
});

describe("campaigns Campaign.lastSessionAt", () => {
  // Which sessions count is the repository's where-clause (canViewSession);
  // its parity with the old filter-then-reduce is pinned by the session
  // repository's integration test. Here: the resolver asks once, as the
  // caller, and formats the answer.
  it("returns null when the campaign has no viewable sessions", async () => {
    const sessionService = makeSessionService();
    const campaignMemberService = makeCampaignMemberService();
    vi.mocked(campaignMemberService.getMembership).mockResolvedValue(
      playerMembership,
    );

    await expect(
      Campaign.lastSessionAt(
        campaign,
        undefined,
        makeContext(sessionService, campaignMemberService, player),
      ),
    ).resolves.toBeNull();
  });

  it("asks for the latest date the caller may see, as the caller", async () => {
    const sessionService = makeSessionService();
    vi.mocked(sessionService.findLatestViewableSessionDate).mockResolvedValue(
      new Date("2024-02-01T00:00:00Z"),
    );
    const campaignMemberService = makeCampaignMemberService();
    vi.mocked(campaignMemberService.getMembership).mockResolvedValue(
      playerMembership,
    );

    await expect(
      Campaign.lastSessionAt(
        campaign,
        undefined,
        makeContext(sessionService, campaignMemberService, player),
      ),
    ).resolves.toBe("2024-02-01T00:00:00.000Z");
    expect(sessionService.findLatestViewableSessionDate).toHaveBeenCalledWith(
      campaign.Id.toString(),
      { userId: player.Id, role: "PLAYER" },
    );
    // One aggregate, not every session and attendee list.
    expect(sessionService.listSessions).not.toHaveBeenCalled();
  });

  it("passes a Storyteller's role through, so every session counts", async () => {
    const sessionService = makeSessionService();
    const campaignMemberService = makeCampaignMemberService();
    vi.mocked(campaignMemberService.getMembership).mockResolvedValue(
      storytellerMembership,
    );

    await Campaign.lastSessionAt(
      campaign,
      undefined,
      makeContext(sessionService, campaignMemberService, player),
    );

    expect(sessionService.findLatestViewableSessionDate).toHaveBeenCalledWith(
      campaign.Id.toString(),
      { userId: player.Id, role: "STORYTELLER" },
    );
  });

  it("returns null when the viewer is logged out or not a member", async () => {
    const sessionService = makeSessionService();
    const campaignMemberService = makeCampaignMemberService();
    vi.mocked(campaignMemberService.getMembership).mockResolvedValue(null);

    await expect(
      Campaign.lastSessionAt(
        campaign,
        undefined,
        makeContext(sessionService, campaignMemberService, null),
      ),
    ).resolves.toBeNull();
    await expect(
      Campaign.lastSessionAt(
        campaign,
        undefined,
        makeContext(sessionService, campaignMemberService, player),
      ),
    ).resolves.toBeNull();
    expect(sessionService.findLatestViewableSessionDate).not.toHaveBeenCalled();
  });
});
