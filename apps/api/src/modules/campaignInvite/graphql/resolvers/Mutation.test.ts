import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  CampaignInvite,
  CampaignMember,
  User,
  UserId,
} from "@campaignos/domain";
import { Mutation } from "./Mutation";
import type { GraphQLContext } from "../../../../graphql/context";
import type { CampaignMemberService } from "../../../campaignMembers/application/CampaignMemberService";
import type { CampaignInviteService } from "../../application/CampaignInviteService";
import type { EntityService } from "../../../entities/application/EntityService";
import { RequestCache } from "../../../../graphql/requestCache";
import { AUTH_RATE_LIMIT, AUTH_RATE_WINDOW_MS } from "../../../../config/env";

function makeCampaignMemberService(): CampaignMemberService {
  return {
    listMembers: vi.fn(),
    getMembership: vi.fn(),
    removeMember: vi.fn(),
    updateMemberRole: vi.fn(),
    transferOwnership: vi.fn(),
  } as unknown as CampaignMemberService;
}

function makeCampaignInviteService(): CampaignInviteService {
  return {
    createInvite: vi.fn(),
    listInvites: vi.fn(),
    revokeInvite: vi.fn(),
    getInviteByToken: vi.fn(),
    acceptInvite: vi.fn(),
  } as unknown as CampaignInviteService;
}

function makeContext(
  campaignMemberService: CampaignMemberService,
  campaignInviteService: CampaignInviteService,
  currentUser: User | null,
): GraphQLContext {
  return {
    // Always-allow limiter: throttling has its own tests
    // (graphql/rateLimitGuard.test.ts, graphql/rateLimit.test.ts).
    clientIp: "127.0.0.1",
    rateLimiter: {
      consume: vi.fn().mockResolvedValue({ allowed: true, retryAfterMs: 0 }),
    },
    campaignMemberService,
    campaignInviteService,
    // requirePlayableCampaign resolves the campaign to check its kind; null
    // (not found) passes through, which is what these tests want.
    campaignService: { getCampaignById: vi.fn().mockResolvedValue(null) },
    currentUser,
    requestCache: new RequestCache(
      {} as unknown as EntityService,
      campaignMemberService,
    ),
  } as GraphQLContext;
}

const campaignId = "campaign-1";
const loggedOutUser = null;
const ownerUser = User.create({
  email: "owner@example.com",
  password: "hashed-password-placeholder",
});
const ownerMembership = CampaignMember.create({
  campaignId,
  userId: ownerUser.Id,
  role: "OWNER",
});

describe("campaignInvite Mutation", () => {
  let campaignMemberService: CampaignMemberService;
  let campaignInviteService: CampaignInviteService;

  beforeEach(() => {
    campaignMemberService = makeCampaignMemberService();
    campaignInviteService = makeCampaignInviteService();
  });

  describe("createCampaignInvite", () => {
    const args = {
      input: {
        campaignId,
        campaignOsNumber: "012345678",
        role: "PLAYER" as const,
      },
    };

    it("rejects with UNAUTHENTICATED when logged out", async () => {
      const context = makeContext(
        campaignMemberService,
        campaignInviteService,
        loggedOutUser,
      );

      await expect(
        Mutation.createCampaignInvite(undefined, args, context),
      ).rejects.toMatchObject({ extensions: { code: "UNAUTHENTICATED" } });
      expect(campaignInviteService.createInvite).not.toHaveBeenCalled();
    });

    it("rejects with FORBIDDEN when the caller is not the owner", async () => {
      vi.mocked(campaignMemberService.getMembership).mockResolvedValue(null);
      const context = makeContext(
        campaignMemberService,
        campaignInviteService,
        ownerUser,
      );

      await expect(
        Mutation.createCampaignInvite(undefined, args, context),
      ).rejects.toMatchObject({ extensions: { code: "FORBIDDEN" } });
      expect(campaignInviteService.createInvite).not.toHaveBeenCalled();
    });

    it("delegates to campaignInviteService with the caller's id when authorized", async () => {
      vi.mocked(campaignMemberService.getMembership).mockResolvedValue(
        ownerMembership,
      );
      const invite = CampaignInvite.create({
        campaignId,
        invitedUserId: UserId.create(),
        role: "PLAYER",
        tokenHash: "hash",
        invitedByUserId: ownerUser.Id,
        expiresAt: new Date(Date.now() + 60 * 60 * 1000),
      });
      vi.mocked(campaignInviteService.createInvite).mockResolvedValue(invite);
      const context = makeContext(
        campaignMemberService,
        campaignInviteService,
        ownerUser,
      );

      const result = await Mutation.createCampaignInvite(
        undefined,
        args,
        context,
      );

      expect(campaignInviteService.createInvite).toHaveBeenCalledWith(
        args.input,
        ownerUser.Id.toString(),
      );
      expect(result).toBe(invite);
    });
  });

  describe("revokeCampaignInvite", () => {
    const args = { campaignId, inviteId: "invite-1" };

    it("rejects with UNAUTHENTICATED when logged out", async () => {
      const context = makeContext(
        campaignMemberService,
        campaignInviteService,
        loggedOutUser,
      );

      await expect(
        Mutation.revokeCampaignInvite(undefined, args, context),
      ).rejects.toMatchObject({ extensions: { code: "UNAUTHENTICATED" } });
      expect(campaignInviteService.revokeInvite).not.toHaveBeenCalled();
    });

    it("rejects with FORBIDDEN when the caller is not the owner", async () => {
      vi.mocked(campaignMemberService.getMembership).mockResolvedValue(null);
      const context = makeContext(
        campaignMemberService,
        campaignInviteService,
        ownerUser,
      );

      await expect(
        Mutation.revokeCampaignInvite(undefined, args, context),
      ).rejects.toMatchObject({ extensions: { code: "FORBIDDEN" } });
      expect(campaignInviteService.revokeInvite).not.toHaveBeenCalled();
    });

    it("delegates to campaignInviteService and returns true when authorized", async () => {
      vi.mocked(campaignMemberService.getMembership).mockResolvedValue(
        ownerMembership,
      );
      vi.mocked(campaignInviteService.revokeInvite).mockResolvedValue(
        undefined,
      );
      const context = makeContext(
        campaignMemberService,
        campaignInviteService,
        ownerUser,
      );

      const result = await Mutation.revokeCampaignInvite(
        undefined,
        args,
        context,
      );

      expect(campaignInviteService.revokeInvite).toHaveBeenCalledWith(
        campaignId,
        "invite-1",
      );
      expect(result).toBe(true);
    });
  });

  describe("acceptCampaignInvite", () => {
    const args = { token: "token-1" };

    it("rejects with UNAUTHENTICATED when logged out", async () => {
      const context = makeContext(
        campaignMemberService,
        campaignInviteService,
        loggedOutUser,
      );

      await expect(
        Mutation.acceptCampaignInvite(undefined, args, context),
      ).rejects.toMatchObject({ extensions: { code: "UNAUTHENTICATED" } });
      expect(campaignInviteService.acceptInvite).not.toHaveBeenCalled();
    });

    it("delegates to campaignInviteService with the current user when logged in", async () => {
      const member = CampaignMember.create({
        campaignId,
        userId: UserId.create(),
        role: "PLAYER",
      });
      vi.mocked(campaignInviteService.acceptInvite).mockResolvedValue(member);
      const context = makeContext(
        campaignMemberService,
        campaignInviteService,
        ownerUser,
      );

      const result = await Mutation.acceptCampaignInvite(
        undefined,
        args,
        context,
      );

      expect(campaignInviteService.acceptInvite).toHaveBeenCalledWith(
        "token-1",
        ownerUser,
        // A password session carries no token scope.
        undefined,
      );
      expect(result).toBe(member);
    });

    // Redeeming a token by guessing it is bounded by nothing else — the
    // invite has no attempt counter and no lockout — so this limiter is the
    // only cap on how many guesses a caller gets, exactly as for
    // confirmEmailChange and resetPassword.
    it("throttles on both the caller's account and their ip", async () => {
      vi.mocked(campaignInviteService.acceptInvite).mockResolvedValue(
        CampaignMember.create({
          campaignId,
          userId: UserId.create(),
          role: "PLAYER",
        }),
      );
      const context = makeContext(
        campaignMemberService,
        campaignInviteService,
        ownerUser,
      );

      await Mutation.acceptCampaignInvite(undefined, args, context);

      expect(context.rateLimiter.consume).toHaveBeenCalledWith(
        `acceptCampaignInvite:user:${ownerUser.Id.toString()}`,
        AUTH_RATE_LIMIT,
        AUTH_RATE_WINDOW_MS,
      );
      expect(context.rateLimiter.consume).toHaveBeenCalledWith(
        "acceptCampaignInvite:ip:127.0.0.1",
        AUTH_RATE_LIMIT,
        AUTH_RATE_WINDOW_MS,
      );
    });

    it("rejects and never reaches the service once the limit is exhausted", async () => {
      const context = makeContext(
        campaignMemberService,
        campaignInviteService,
        ownerUser,
      );
      vi.mocked(context.rateLimiter.consume).mockResolvedValue({
        allowed: false,
        retryAfterMs: 1000,
      });

      await expect(
        Mutation.acceptCampaignInvite(undefined, args, context),
      ).rejects.toThrow();

      expect(campaignInviteService.acceptInvite).not.toHaveBeenCalled();
    });
  });
});
