import { describe, expect, it, vi } from "vitest";
import {
  Campaign,
  CampaignInvite,
  CampaignMember,
  User,
} from "@campaignos/domain";
import { Query } from "./Query";
import type { GraphQLContext } from "../../../../graphql/context";
import type { CampaignMemberService } from "../../../campaignMembers/application/CampaignMemberService";
import type { CampaignInviteService } from "../../application/CampaignInviteService";
import type { CampaignService } from "../../../campaigns/application/CampaignService";
import type { UserRepository } from "@campaignos/domain";
import type { EntityService } from "../../../entities/application/EntityService";
import { RequestCache } from "../../../../graphql/requestCache";

function makeCampaignMemberService(): CampaignMemberService {
  return {
    listMembers: vi.fn(),
    getMembership: vi.fn(),
  } as unknown as CampaignMemberService;
}

function makeCampaignInviteService(): CampaignInviteService {
  return {
    listInvites: vi.fn(),
    getInviteByToken: vi.fn(),
  } as unknown as CampaignInviteService;
}

function makeCampaignService(): CampaignService {
  return {
    getCampaignById: vi.fn(),
  } as unknown as CampaignService;
}

function makeUserRepository(): UserRepository {
  return {
    findById: vi.fn(),
    findByEmail: vi.fn(),
    existsByEmail: vi.fn(),
    findByCampaignOsNumber: vi.fn(),
    existsByCampaignOsNumber: vi.fn(),
    create: vi.fn(),
    update: vi.fn(),
    listPaginated: vi.fn(),
  } as unknown as UserRepository;
}

function makeContext(overrides: Partial<GraphQLContext>): GraphQLContext {
  const campaignMemberService =
    overrides.campaignMemberService ?? makeCampaignMemberService();
  return {
    // Always-allow limiter: throttling has its own tests
    // (graphql/rateLimitGuard.test.ts, graphql/rateLimit.test.ts).
    clientIp: "127.0.0.1",
    rateLimiter: {
      consume: vi.fn().mockResolvedValue({ allowed: true, retryAfterMs: 0 }),
    },
    campaignMemberService,
    campaignInviteService: makeCampaignInviteService(),
    campaignService: makeCampaignService(),
    userRepository: makeUserRepository(),
    currentUser: null,
    ...overrides,
    requestCache: new RequestCache(
      {} as unknown as EntityService,
      campaignMemberService,
    ),
  } as GraphQLContext;
}

const campaignId = "campaign-1";
const ownerUser = User.create({
  email: "owner@example.com",
  password: "hashed-password-placeholder",
});
const ownerMembership = CampaignMember.create({
  campaignId,
  userId: ownerUser.Id,
  role: "OWNER",
});
const invitedUser = User.create({
  email: "invitee@example.com",
  password: "hashed-password-placeholder",
  campaignOsNumber: "012345678",
});

describe("campaignInvite Query", () => {
  describe("campaignInvites", () => {
    it("rejects with UNAUTHENTICATED when logged out", async () => {
      const context = makeContext({ currentUser: null });

      await expect(
        Query.campaignInvites(undefined, { campaignId }, context),
      ).rejects.toMatchObject({ extensions: { code: "UNAUTHENTICATED" } });
    });

    it("rejects with FORBIDDEN when the caller is not a member", async () => {
      const campaignMemberService = makeCampaignMemberService();
      vi.mocked(campaignMemberService.getMembership).mockResolvedValue(null);
      const context = makeContext({
        campaignMemberService,
        currentUser: ownerUser,
      });

      await expect(
        Query.campaignInvites(undefined, { campaignId }, context),
      ).rejects.toMatchObject({ extensions: { code: "FORBIDDEN" } });
    });

    it("delegates to campaignInviteService when authorized", async () => {
      const campaignMemberService = makeCampaignMemberService();
      vi.mocked(campaignMemberService.getMembership).mockResolvedValue(
        ownerMembership,
      );
      const campaignInviteService = makeCampaignInviteService();
      const invites: CampaignInvite[] = [];
      vi.mocked(campaignInviteService.listInvites).mockResolvedValue(invites);
      const context = makeContext({
        campaignMemberService,
        campaignInviteService,
        currentUser: ownerUser,
      });

      const result = await Query.campaignInvites(
        undefined,
        { campaignId },
        context,
      );

      expect(campaignInviteService.listInvites).toHaveBeenCalledWith(
        campaignId,
      );
      expect(result).toBe(invites);
    });
  });

  describe("campaignInviteByToken", () => {
    it("returns null when no invite matches the token", async () => {
      const campaignInviteService = makeCampaignInviteService();
      vi.mocked(campaignInviteService.getInviteByToken).mockResolvedValue(null);
      const context = makeContext({ campaignInviteService });

      await expect(
        Query.campaignInviteByToken(undefined, { token: "missing" }, context),
      ).resolves.toBeNull();
    });

    // Unauthenticated by design — the accept page renders before the
    // invitee has an account — so the throttle is the only thing bounding
    // how many tokens can be tried.
    it("rejects with TOO_MANY_REQUESTS once the limit is exhausted", async () => {
      const campaignInviteService = makeCampaignInviteService();
      const context = makeContext({ campaignInviteService });
      vi.mocked(context.rateLimiter.consume).mockResolvedValue({
        allowed: false,
        retryAfterMs: 1000,
      });

      await expect(
        Query.campaignInviteByToken(undefined, { token: "guess" }, context),
      ).rejects.toMatchObject({ extensions: { code: "TOO_MANY_REQUESTS" } });
      expect(campaignInviteService.getInviteByToken).not.toHaveBeenCalled();
    });

    it("returns null when the invite's campaign no longer exists", async () => {
      const invite = CampaignInvite.create({
        campaignId,
        invitedUserId: invitedUser.Id,
        role: "PLAYER",
        tokenHash: "hash",
        invitedByUserId: ownerUser.Id,
        expiresAt: new Date(Date.now() + 60 * 60 * 1000),
      });
      const campaignInviteService = makeCampaignInviteService();
      vi.mocked(campaignInviteService.getInviteByToken).mockResolvedValue(
        invite,
      );
      const campaignService = makeCampaignService();
      vi.mocked(campaignService.getCampaignById).mockResolvedValue(null);
      const userRepository = makeUserRepository();
      vi.mocked(userRepository.findById).mockResolvedValue(invitedUser);
      const context = makeContext({
        campaignInviteService,
        campaignService,
        userRepository,
      });

      await expect(
        Query.campaignInviteByToken(undefined, { token: "token" }, context),
      ).resolves.toBeNull();
    });

    it("returns null when the invited account no longer exists", async () => {
      const invite = CampaignInvite.create({
        campaignId,
        invitedUserId: invitedUser.Id,
        role: "PLAYER",
        tokenHash: "hash",
        invitedByUserId: ownerUser.Id,
        expiresAt: new Date(Date.now() + 60 * 60 * 1000),
      });
      const campaignInviteService = makeCampaignInviteService();
      vi.mocked(campaignInviteService.getInviteByToken).mockResolvedValue(
        invite,
      );
      const campaignService = makeCampaignService();
      vi.mocked(campaignService.getCampaignById).mockResolvedValue(
        Campaign.create({ name: "The Ash Company War" }),
      );
      const userRepository = makeUserRepository();
      vi.mocked(userRepository.findById).mockResolvedValue(null);
      const context = makeContext({
        campaignInviteService,
        campaignService,
        userRepository,
      });

      await expect(
        Query.campaignInviteByToken(undefined, { token: "token" }, context),
      ).resolves.toBeNull();
    });

    it("returns a preview with the campaign name and invitee's displayName when valid", async () => {
      const invite = CampaignInvite.create({
        campaignId,
        invitedUserId: invitedUser.Id,
        role: "OBSERVER",
        tokenHash: "hash",
        invitedByUserId: ownerUser.Id,
        expiresAt: new Date(Date.now() + 60 * 60 * 1000),
      });
      const campaignInviteService = makeCampaignInviteService();
      vi.mocked(campaignInviteService.getInviteByToken).mockResolvedValue(
        invite,
      );
      const campaign = Campaign.create({ name: "The Ash Company War" });
      const campaignService = makeCampaignService();
      vi.mocked(campaignService.getCampaignById).mockResolvedValue(campaign);
      const userRepository = makeUserRepository();
      vi.mocked(userRepository.findById).mockResolvedValue(invitedUser);
      const context = makeContext({
        campaignInviteService,
        campaignService,
        userRepository,
      });

      const result = await Query.campaignInviteByToken(
        undefined,
        { token: "token" },
        context,
      );

      expect(result).toEqual({
        campaignName: "The Ash Company War",
        invitedUserId: invitedUser.Id.toString(),
        invitedUserDisplayName: invitedUser.DisplayName,
        invitedUserAvatarUrl: invitedUser.AvatarUrl,
        role: "OBSERVER",
      });
    });
  });

  describe("userByCampaignOsNumber", () => {
    it("rejects with UNAUTHENTICATED when logged out", async () => {
      const context = makeContext({ currentUser: null });

      await expect(
        Query.userByCampaignOsNumber(
          undefined,
          { campaignId, campaignOsNumber: "012345678" },
          context,
        ),
      ).rejects.toMatchObject({ extensions: { code: "UNAUTHENTICATED" } });
    });

    it("rejects with FORBIDDEN when the caller lacks MANAGE_MEMBERS", async () => {
      const campaignMemberService = makeCampaignMemberService();
      vi.mocked(campaignMemberService.getMembership).mockResolvedValue(
        CampaignMember.create({
          campaignId,
          userId: ownerUser.Id,
          role: "PLAYER",
        }),
      );
      const context = makeContext({
        campaignMemberService,
        currentUser: ownerUser,
      });

      await expect(
        Query.userByCampaignOsNumber(
          undefined,
          { campaignId, campaignOsNumber: "012345678" },
          context,
        ),
      ).rejects.toMatchObject({ extensions: { code: "FORBIDDEN" } });
    });

    it("returns null when no account has that number", async () => {
      const campaignMemberService = makeCampaignMemberService();
      vi.mocked(campaignMemberService.getMembership).mockResolvedValue(
        ownerMembership,
      );
      const userRepository = makeUserRepository();
      vi.mocked(userRepository.findByCampaignOsNumber).mockResolvedValue(null);
      const context = makeContext({
        campaignMemberService,
        userRepository,
        currentUser: ownerUser,
      });

      await expect(
        Query.userByCampaignOsNumber(
          undefined,
          { campaignId, campaignOsNumber: "012345678" },
          context,
        ),
      ).resolves.toBeNull();
    });

    it("returns null for a deleted account", async () => {
      const deleted = User.create({
        email: "gone@example.com",
        password: "hashed-password-placeholder",
        campaignOsNumber: "999999999",
      });
      deleted.markDeleted();
      const campaignMemberService = makeCampaignMemberService();
      vi.mocked(campaignMemberService.getMembership).mockResolvedValue(
        ownerMembership,
      );
      const userRepository = makeUserRepository();
      vi.mocked(userRepository.findByCampaignOsNumber).mockResolvedValue(
        deleted,
      );
      const context = makeContext({
        campaignMemberService,
        userRepository,
        currentUser: ownerUser,
      });

      await expect(
        Query.userByCampaignOsNumber(
          undefined,
          { campaignId, campaignOsNumber: "999999999" },
          context,
        ),
      ).resolves.toBeNull();
    });

    it("returns the matching account", async () => {
      const campaignMemberService = makeCampaignMemberService();
      vi.mocked(campaignMemberService.getMembership).mockResolvedValue(
        ownerMembership,
      );
      const userRepository = makeUserRepository();
      vi.mocked(userRepository.findByCampaignOsNumber).mockResolvedValue(
        invitedUser,
      );
      const context = makeContext({
        campaignMemberService,
        userRepository,
        currentUser: ownerUser,
      });

      const result = await Query.userByCampaignOsNumber(
        undefined,
        { campaignId, campaignOsNumber: "012345678" },
        context,
      );

      expect(result).toBe(invitedUser);
      expect(userRepository.findByCampaignOsNumber).toHaveBeenCalledWith(
        "012345678",
      );
    });
  });
});
