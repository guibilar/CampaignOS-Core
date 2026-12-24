import { beforeEach, describe, expect, it, vi } from "vitest";
import { CampaignMember, User } from "@campaignos/domain";
import { Mutation } from "./Mutation";
import type { GraphQLContext } from "../../../../graphql/context";
import type { CampaignMemberService } from "../../application/CampaignMemberService";
import type { EntityService } from "../../../entities/application/EntityService";
import { RequestCache } from "../../../../graphql/requestCache";

function makeCampaignMemberService(): CampaignMemberService {
  return {
    listMembers: vi.fn(),
    getMembership: vi.fn(),
    removeMember: vi.fn(),
    updateMemberRole: vi.fn(),
    transferOwnership: vi.fn(),
  } as unknown as CampaignMemberService;
}

function makeContext(
  campaignMemberService: CampaignMemberService,
  currentUser: User | null,
): GraphQLContext {
  return {
    campaignMemberService,
    currentUser,
    pubSub: { publish: vi.fn() },
    requestCache: new RequestCache(
      {} as unknown as EntityService,
      campaignMemberService,
    ),
  } as unknown as GraphQLContext;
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

describe("campaignMembers Mutation", () => {
  let campaignMemberService: CampaignMemberService;

  beforeEach(() => {
    campaignMemberService = makeCampaignMemberService();
  });

  describe("removeCampaignMember", () => {
    const args = { campaignId, userId: "user-1" };

    it("rejects with UNAUTHENTICATED when logged out", async () => {
      const context = makeContext(campaignMemberService, loggedOutUser);

      await expect(
        Mutation.removeCampaignMember(undefined, args, context),
      ).rejects.toMatchObject({
        extensions: { code: "UNAUTHENTICATED" },
      });
      expect(campaignMemberService.removeMember).not.toHaveBeenCalled();
    });

    it("rejects with FORBIDDEN when the caller is not the owner", async () => {
      vi.mocked(campaignMemberService.getMembership).mockResolvedValue(null);
      const context = makeContext(campaignMemberService, ownerUser);

      await expect(
        Mutation.removeCampaignMember(undefined, args, context),
      ).rejects.toMatchObject({
        extensions: { code: "FORBIDDEN" },
      });
      expect(campaignMemberService.removeMember).not.toHaveBeenCalled();
    });

    it("delegates to campaignMemberService and returns true when the caller is the owner", async () => {
      vi.mocked(campaignMemberService.getMembership).mockResolvedValue(
        ownerMembership,
      );
      vi.mocked(campaignMemberService.removeMember).mockResolvedValue(
        undefined,
      );
      const context = makeContext(campaignMemberService, ownerUser);

      const result = await Mutation.removeCampaignMember(
        undefined,
        args,
        context,
      );

      expect(campaignMemberService.removeMember).toHaveBeenCalledWith(
        campaignId,
        "user-1",
      );
      expect(result).toBe(true);
      // The removed member's open desktop is told at once.
      expect(context.pubSub.publish).toHaveBeenCalledWith(
        "accessRevoked",
        "*",
        {
          kind: "MEMBERSHIP",
          userId: "user-1",
          campaignId,
          reason: "REMOVED",
        },
      );
    });
  });

  describe("updateCampaignMemberRole", () => {
    const args = {
      input: { campaignId, userId: "user-1", role: "STORYTELLER" as const },
    };

    it("rejects with UNAUTHENTICATED when logged out", async () => {
      const context = makeContext(campaignMemberService, loggedOutUser);

      await expect(
        Mutation.updateCampaignMemberRole(undefined, args, context),
      ).rejects.toMatchObject({
        extensions: { code: "UNAUTHENTICATED" },
      });
      expect(campaignMemberService.updateMemberRole).not.toHaveBeenCalled();
    });

    it("rejects with FORBIDDEN when the caller is not the owner", async () => {
      vi.mocked(campaignMemberService.getMembership).mockResolvedValue(null);
      const context = makeContext(campaignMemberService, ownerUser);

      await expect(
        Mutation.updateCampaignMemberRole(undefined, args, context),
      ).rejects.toMatchObject({
        extensions: { code: "FORBIDDEN" },
      });
      expect(campaignMemberService.updateMemberRole).not.toHaveBeenCalled();
    });

    it("rejects an API token, even the owner's", async () => {
      vi.mocked(campaignMemberService.getMembership).mockResolvedValue(
        ownerMembership,
      );
      const context = {
        ...makeContext(campaignMemberService, ownerUser),
        tokenKind: "API_TOKEN",
      } as GraphQLContext;

      await expect(
        Mutation.transferCampaignOwnership(undefined, args, context),
      ).rejects.toMatchObject({
        extensions: { code: "FORBIDDEN" },
      });
      expect(campaignMemberService.transferOwnership).not.toHaveBeenCalled();
    });

    it("delegates to campaignMemberService when the caller is the owner", async () => {
      vi.mocked(campaignMemberService.getMembership).mockResolvedValue(
        ownerMembership,
      );
      const updated = CampaignMember.create({
        campaignId,
        userId: ownerUser.Id,
        role: "STORYTELLER",
      });
      vi.mocked(campaignMemberService.updateMemberRole).mockResolvedValue(
        updated,
      );
      const context = makeContext(campaignMemberService, ownerUser);

      const result = await Mutation.updateCampaignMemberRole(
        undefined,
        args,
        context,
      );

      expect(campaignMemberService.updateMemberRole).toHaveBeenCalledWith(
        args.input,
      );
      expect(result).toBe(updated);
    });
  });

  describe("transferCampaignOwnership", () => {
    const args = { campaignId, userId: "user-1" };

    it("rejects with UNAUTHENTICATED when logged out", async () => {
      const context = makeContext(campaignMemberService, loggedOutUser);

      await expect(
        Mutation.transferCampaignOwnership(undefined, args, context),
      ).rejects.toMatchObject({
        extensions: { code: "UNAUTHENTICATED" },
      });
      expect(campaignMemberService.transferOwnership).not.toHaveBeenCalled();
    });

    it("rejects with FORBIDDEN when the caller is not the owner", async () => {
      vi.mocked(campaignMemberService.getMembership).mockResolvedValue(null);
      const context = makeContext(campaignMemberService, ownerUser);

      await expect(
        Mutation.transferCampaignOwnership(undefined, args, context),
      ).rejects.toMatchObject({
        extensions: { code: "FORBIDDEN" },
      });
      expect(campaignMemberService.transferOwnership).not.toHaveBeenCalled();
    });

    it("delegates to campaignMemberService when the caller is the owner", async () => {
      vi.mocked(campaignMemberService.getMembership).mockResolvedValue(
        ownerMembership,
      );
      const newOwner = CampaignMember.create({
        campaignId,
        userId: ownerUser.Id,
        role: "OWNER",
      });
      vi.mocked(campaignMemberService.transferOwnership).mockResolvedValue(
        newOwner,
      );
      const context = makeContext(campaignMemberService, ownerUser);

      const result = await Mutation.transferCampaignOwnership(
        undefined,
        args,
        context,
      );

      // The caller is named as the expected owner, so a second tab that
      // already passed the guard can't transfer a campaign it no longer owns.
      expect(campaignMemberService.transferOwnership).toHaveBeenCalledWith(
        campaignId,
        "user-1",
        { expectedOwnerUserId: ownerMembership.UserId.toString() },
      );
      expect(result).toBe(newOwner);
    });
  });
});
