import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  CampaignMember,
  CampaignMemberRepository,
  NotFoundError,
  User,
  UserId,
  ValidationError,
} from "@campaignos/domain";
import { CampaignMemberService } from "./CampaignMemberService";

function makeCampaignMemberRepository(): CampaignMemberRepository {
  return {
    listByCampaign: vi.fn(),
    findByCampaignAndUser: vi.fn(),
    create: vi.fn(),
    update: vi.fn(),
    delete: vi.fn(),
    transferOwnership: vi.fn(),
  };
}

const campaignId = "campaign-1";

describe("CampaignMemberService", () => {
  let campaignMemberRepository: CampaignMemberRepository;
  let service: CampaignMemberService;
  let findUser: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    campaignMemberRepository = makeCampaignMemberRepository();
    findUser = vi
      .fn()
      .mockResolvedValue(
        User.create({ email: "member@example.com", password: "x".repeat(60) }),
      );
    service = new CampaignMemberService(campaignMemberRepository, {
      findById: findUser,
    });
  });

  describe("listMembers", () => {
    it("delegates to the repository", async () => {
      const members = [
        CampaignMember.create({
          campaignId,
          userId: UserId.create(),
          role: "PLAYER",
        }),
      ];
      vi.mocked(campaignMemberRepository.listByCampaign).mockResolvedValue(
        members,
      );

      await expect(service.listMembers(campaignId)).resolves.toBe(members);
      expect(campaignMemberRepository.listByCampaign).toHaveBeenCalledWith(
        campaignId,
      );
    });
  });

  describe("leaveCampaign", () => {
    it("removes the caller from the campaign", async () => {
      const userId = UserId.create();
      vi.mocked(
        campaignMemberRepository.findByCampaignAndUser,
      ).mockResolvedValue(
        CampaignMember.create({ campaignId, userId, role: "PLAYER" }),
      );

      await service.leaveCampaign(campaignId, userId.toString());

      expect(campaignMemberRepository.delete).toHaveBeenCalledWith(
        campaignId,
        userId,
      );
    });

    // Leaving must not become a back door around the invariant removeMember
    // already enforces.
    it("rejects the OWNER leaving so the campaign is never orphaned", async () => {
      const userId = UserId.create();
      vi.mocked(
        campaignMemberRepository.findByCampaignAndUser,
      ).mockResolvedValue(
        CampaignMember.create({ campaignId, userId, role: "OWNER" }),
      );

      await expect(
        service.leaveCampaign(campaignId, userId.toString()),
      ).rejects.toThrow(ValidationError);
      expect(campaignMemberRepository.delete).not.toHaveBeenCalled();
    });

    it("throws NotFoundError when the caller is not a member", async () => {
      vi.mocked(
        campaignMemberRepository.findByCampaignAndUser,
      ).mockResolvedValue(null);

      await expect(
        service.leaveCampaign(campaignId, "missing-user"),
      ).rejects.toThrow(NotFoundError);
    });
  });

  describe("removeMember", () => {
    it("throws NotFoundError when the user is not a member", async () => {
      vi.mocked(
        campaignMemberRepository.findByCampaignAndUser,
      ).mockResolvedValue(null);

      await expect(
        service.removeMember(campaignId, "missing-user"),
      ).rejects.toThrow(NotFoundError);
      expect(campaignMemberRepository.delete).not.toHaveBeenCalled();
    });

    it("deletes the member when found", async () => {
      const userId = UserId.create();
      vi.mocked(
        campaignMemberRepository.findByCampaignAndUser,
      ).mockResolvedValue(
        CampaignMember.create({ campaignId, userId, role: "PLAYER" }),
      );

      await service.removeMember(campaignId, userId.toString());

      expect(campaignMemberRepository.delete).toHaveBeenCalledWith(
        campaignId,
        userId,
      );
    });

    it("rejects removing the OWNER so the campaign is never orphaned", async () => {
      const userId = UserId.create();
      vi.mocked(
        campaignMemberRepository.findByCampaignAndUser,
      ).mockResolvedValue(
        CampaignMember.create({ campaignId, userId, role: "OWNER" }),
      );

      await expect(
        service.removeMember(campaignId, userId.toString()),
      ).rejects.toThrow(ValidationError);
      expect(campaignMemberRepository.delete).not.toHaveBeenCalled();
    });
  });

  describe("updateMemberRole", () => {
    it("throws NotFoundError when the user is not a member", async () => {
      vi.mocked(
        campaignMemberRepository.findByCampaignAndUser,
      ).mockResolvedValue(null);

      await expect(
        service.updateMemberRole({
          campaignId,
          userId: "missing-user",
          role: "STORYTELLER",
        }),
      ).rejects.toThrow(NotFoundError);
    });

    it("changes the role and persists it", async () => {
      const userId = UserId.create();
      const member = CampaignMember.create({
        campaignId,
        userId,
        role: "PLAYER",
      });
      vi.mocked(
        campaignMemberRepository.findByCampaignAndUser,
      ).mockResolvedValue(member);

      const updated = await service.updateMemberRole({
        campaignId,
        userId: userId.toString(),
        role: "STORYTELLER",
      });

      expect(updated.Role).toBe("STORYTELLER");
      expect(campaignMemberRepository.update).toHaveBeenCalledWith(
        member,
        "PLAYER",
      );
    });

    it.each(["CO_STORYTELLER", "OBSERVER"] as const)(
      "changes the role to %s",
      async (role) => {
        const userId = UserId.create();
        const member = CampaignMember.create({
          campaignId,
          userId,
          role: "PLAYER",
        });
        vi.mocked(
          campaignMemberRepository.findByCampaignAndUser,
        ).mockResolvedValue(member);

        const updated = await service.updateMemberRole({
          campaignId,
          userId: userId.toString(),
          role,
        });

        expect(updated.Role).toBe(role);
      },
    );

    it("rejects promoting a member to OWNER when the campaign already has one", async () => {
      const userId = UserId.create();
      const member = CampaignMember.create({
        campaignId,
        userId,
        role: "PLAYER",
      });
      vi.mocked(
        campaignMemberRepository.findByCampaignAndUser,
      ).mockResolvedValue(member);
      vi.mocked(campaignMemberRepository.listByCampaign).mockResolvedValue([
        CampaignMember.create({
          campaignId,
          userId: UserId.create(),
          role: "OWNER",
        }),
        member,
      ]);

      await expect(
        service.updateMemberRole({
          campaignId,
          userId: userId.toString(),
          role: "OWNER",
        }),
      ).rejects.toThrow(ValidationError);
      expect(campaignMemberRepository.update).not.toHaveBeenCalled();
    });

    it("rejects demoting the OWNER so the campaign is never orphaned", async () => {
      const userId = UserId.create();
      const member = CampaignMember.create({
        campaignId,
        userId,
        role: "OWNER",
      });
      vi.mocked(
        campaignMemberRepository.findByCampaignAndUser,
      ).mockResolvedValue(member);

      await expect(
        service.updateMemberRole({
          campaignId,
          userId: userId.toString(),
          role: "PLAYER",
        }),
      ).rejects.toThrow(ValidationError);
      expect(campaignMemberRepository.update).not.toHaveBeenCalled();
    });

    it("allows re-affirming the role of the existing OWNER", async () => {
      const userId = UserId.create();
      const member = CampaignMember.create({
        campaignId,
        userId,
        role: "OWNER",
      });
      vi.mocked(
        campaignMemberRepository.findByCampaignAndUser,
      ).mockResolvedValue(member);

      const updated = await service.updateMemberRole({
        campaignId,
        userId: userId.toString(),
        role: "OWNER",
      });

      expect(updated.Role).toBe("OWNER");
      expect(campaignMemberRepository.listByCampaign).not.toHaveBeenCalled();
      expect(campaignMemberRepository.update).toHaveBeenCalledWith(
        member,
        "OWNER",
      );
    });
  });

  describe("transferOwnership", () => {
    function playerMember() {
      const member = CampaignMember.create({
        campaignId,
        userId: UserId.create(),
        role: "PLAYER",
      });
      vi.mocked(
        campaignMemberRepository.findByCampaignAndUser,
      ).mockResolvedValue(member);
      return member;
    }

    it("refuses a target whose account was deleted", async () => {
      const member = playerMember();
      const account = User.create({
        email: "gone@example.com",
        password: "x".repeat(60),
      });
      account.markDeleted();
      findUser.mockResolvedValue(account);

      await expect(
        service.transferOwnership(campaignId, member.UserId.toString()),
      ).rejects.toThrow(ValidationError);
      expect(campaignMemberRepository.transferOwnership).not.toHaveBeenCalled();
    });

    it("refuses a target whose account is banned", async () => {
      const member = playerMember();
      const account = User.create({
        email: "banned@example.com",
        password: "x".repeat(60),
      });
      account.ban();
      findUser.mockResolvedValue(account);

      await expect(
        service.transferOwnership(campaignId, member.UserId.toString()),
      ).rejects.toThrow(ValidationError);
      expect(campaignMemberRepository.transferOwnership).not.toHaveBeenCalled();
    });

    it("throws NotFoundError when the new owner is not a member", async () => {
      vi.mocked(
        campaignMemberRepository.findByCampaignAndUser,
      ).mockResolvedValue(null);

      await expect(
        service.transferOwnership(campaignId, "missing-user"),
      ).rejects.toThrow(NotFoundError);
      expect(campaignMemberRepository.transferOwnership).not.toHaveBeenCalled();
    });

    it("is a no-op when the target is already the owner", async () => {
      const userId = UserId.create();
      const member = CampaignMember.create({
        campaignId,
        userId,
        role: "OWNER",
      });
      vi.mocked(
        campaignMemberRepository.findByCampaignAndUser,
      ).mockResolvedValue(member);

      const result = await service.transferOwnership(
        campaignId,
        userId.toString(),
      );

      expect(result).toBe(member);
      expect(campaignMemberRepository.transferOwnership).not.toHaveBeenCalled();
    });

    // The current owner is resolved and demoted inside the repository's
    // transaction now, not read here first — so the service delegates without
    // naming the outgoing owner. It must NOT read the member list outside that
    // transaction, which was the TOCTOU window that let two concurrent
    // transfers leave two OWNERs.
    it("delegates the transfer to the transaction without resolving the owner outside it", async () => {
      const newOwnerId = UserId.create();
      const newOwner = CampaignMember.create({
        campaignId,
        userId: newOwnerId,
        role: "PLAYER",
      });
      vi.mocked(
        campaignMemberRepository.findByCampaignAndUser,
      ).mockResolvedValue(newOwner);

      const result = await service.transferOwnership(
        campaignId,
        newOwnerId.toString(),
      );

      expect(result.Role).toBe("OWNER");
      // null for the outgoing owner: the repository resolves it in-transaction.
      expect(campaignMemberRepository.transferOwnership).toHaveBeenCalledWith(
        campaignId,
        null,
        newOwnerId,
        "STORYTELLER",
        { onlyIfOwnerCannotSignIn: undefined },
      );
      // No pre-transaction read of the member list — that read was the race.
      expect(campaignMemberRepository.listByCampaign).not.toHaveBeenCalled();
    });

    it("passes the expected owner through for the repository to check", async () => {
      const newOwnerId = UserId.create();
      const callerId = UserId.create();
      vi.mocked(
        campaignMemberRepository.findByCampaignAndUser,
      ).mockResolvedValue(
        CampaignMember.create({
          campaignId,
          userId: newOwnerId,
          role: "PLAYER",
        }),
      );

      await service.transferOwnership(campaignId, newOwnerId.toString(), {
        expectedOwnerUserId: callerId.toString(),
      });

      const [, expected] = vi.mocked(campaignMemberRepository.transferOwnership)
        .mock.calls[0];
      expect(expected?.toString()).toBe(callerId.toString());
    });
  });
});
