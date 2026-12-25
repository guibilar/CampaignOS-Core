import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  Campaign,
  CampaignInvite,
  CampaignInviteRepository,
  CampaignMember,
  CampaignMemberRepository,
  CampaignRepository,
  ForbiddenError,
  NotFoundError,
  User,
  UserId,
  UserRepository,
  ValidationError,
} from "@campaignos/domain";
import { CampaignInviteService } from "./CampaignInviteService";
import { EmailService } from "./EmailService";

function makeCampaignInviteRepository(): CampaignInviteRepository {
  return {
    findById: vi.fn(),
    findByTokenHash: vi.fn(),
    findPendingByCampaignAndUser: vi.fn(),
    listByCampaign: vi.fn(),
    create: vi.fn(),
    update: vi.fn(),
    acceptAndCreateMember: vi.fn(),
  };
}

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

function makeCampaignRepository(): CampaignRepository {
  return {
    findById: vi.fn(),
    existsByName: vi.fn(),
    create: vi.fn(),
    update: vi.fn(),
    archive: vi.fn(),
    listCampaigns: vi.fn(),
    listScenarios: vi.fn(),
  };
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
  };
}

function makeEmailService(): EmailService {
  return {
    sendCampaignInvite: vi.fn(),
    sendAdminInvite: vi.fn(),
    sendPasswordReset: vi.fn(),
  };
}

const campaignId = "campaign-1";
const invitedByUserId = UserId.create().toString();
const CAMPAIGN_OS_NUMBER = "012345678";

describe("CampaignInviteService", () => {
  let campaignInviteRepository: CampaignInviteRepository;
  let campaignMemberRepository: CampaignMemberRepository;
  let campaignRepository: CampaignRepository;
  let userRepository: UserRepository;
  let emailService: EmailService;
  let service: CampaignInviteService;
  let invitedUser: User;

  beforeEach(() => {
    campaignInviteRepository = makeCampaignInviteRepository();
    campaignMemberRepository = makeCampaignMemberRepository();
    campaignRepository = makeCampaignRepository();
    userRepository = makeUserRepository();
    emailService = makeEmailService();
    service = new CampaignInviteService(
      campaignInviteRepository,
      campaignMemberRepository,
      campaignRepository,
      userRepository,
      emailService,
    );

    invitedUser = User.create({
      email: "invitee@example.com",
      password: "hashed-password-placeholder",
      campaignOsNumber: CAMPAIGN_OS_NUMBER,
    });

    vi.mocked(campaignRepository.findById).mockResolvedValue(
      Campaign.create({ name: "The Ash Company War" }),
    );
    vi.mocked(userRepository.findByCampaignOsNumber).mockResolvedValue(
      invitedUser,
    );
    vi.mocked(campaignMemberRepository.findByCampaignAndUser).mockResolvedValue(
      null,
    );
    vi.mocked(
      campaignInviteRepository.findPendingByCampaignAndUser,
    ).mockResolvedValue(null);
  });

  describe("createInvite", () => {
    const dto = {
      campaignId,
      campaignOsNumber: CAMPAIGN_OS_NUMBER,
      role: "PLAYER" as const,
    };

    it("rejects inviting directly as OWNER", async () => {
      await expect(
        service.createInvite({ ...dto, role: "OWNER" }, invitedByUserId),
      ).rejects.toThrow(ValidationError);
      expect(campaignInviteRepository.create).not.toHaveBeenCalled();
    });

    it("throws NotFoundError when the campaign does not exist", async () => {
      vi.mocked(campaignRepository.findById).mockResolvedValue(null);

      await expect(service.createInvite(dto, invitedByUserId)).rejects.toThrow(
        NotFoundError,
      );
    });

    it("refuses to invite into an archived campaign", async () => {
      const archived = Campaign.create({ name: "The Ash Company War" });
      archived.archive();
      vi.mocked(campaignRepository.findById).mockResolvedValue(archived);

      await expect(service.createInvite(dto, invitedByUserId)).rejects.toThrow(
        "archived",
      );
      expect(campaignInviteRepository.create).not.toHaveBeenCalled();
    });

    it("throws NotFoundError when no account has that CampaignOS number", async () => {
      vi.mocked(userRepository.findByCampaignOsNumber).mockResolvedValue(null);

      await expect(service.createInvite(dto, invitedByUserId)).rejects.toThrow(
        NotFoundError,
      );
      expect(campaignInviteRepository.create).not.toHaveBeenCalled();
    });

    it("throws NotFoundError when the account has been deleted", async () => {
      invitedUser.markDeleted();

      await expect(service.createInvite(dto, invitedByUserId)).rejects.toThrow(
        NotFoundError,
      );
      expect(campaignInviteRepository.create).not.toHaveBeenCalled();
    });

    it("rejects when the invited account is already a current member", async () => {
      vi.mocked(
        campaignMemberRepository.findByCampaignAndUser,
      ).mockResolvedValue(
        CampaignMember.create({
          campaignId,
          userId: invitedUser.Id,
          role: "PLAYER",
        }),
      );

      await expect(service.createInvite(dto, invitedByUserId)).rejects.toThrow(
        ValidationError,
      );
      expect(campaignInviteRepository.create).not.toHaveBeenCalled();
    });

    it("creates a new PENDING invite targeting the resolved account and sends it", async () => {
      const invite = await service.createInvite(dto, invitedByUserId);

      expect(invite.InvitedUserId.equals(invitedUser.Id)).toBe(true);
      expect(invite.Role).toBe("PLAYER");
      expect(invite.CampaignId).toBe(campaignId);
      expect(campaignInviteRepository.create).toHaveBeenCalledWith(invite);
      expect(campaignInviteRepository.update).not.toHaveBeenCalled();
      expect(emailService.sendCampaignInvite).toHaveBeenCalledWith(
        expect.objectContaining({
          to: invitedUser.Email,
          campaignName: "The Ash Company War",
          role: "PLAYER",
          // In the fragment, so it never reaches an access log.
          acceptUrl: expect.stringMatching(/\/invites#[^/]+$/),
        }),
      );
    });

    it("reissues an existing PENDING invite instead of creating a duplicate", async () => {
      const existingInvite = CampaignInvite.create({
        campaignId,
        invitedUserId: invitedUser.Id,
        role: "OBSERVER",
        tokenHash: "old-hash",
        invitedByUserId: UserId.create(),
        expiresAt: new Date(Date.now() + 60 * 60 * 1000),
      });
      vi.mocked(
        campaignInviteRepository.findPendingByCampaignAndUser,
      ).mockResolvedValue(existingInvite);

      const invite = await service.createInvite(dto, invitedByUserId);

      expect(invite).toBe(existingInvite);
      expect(invite.Role).toBe("PLAYER");
      expect(invite.TokenHash).not.toBe("old-hash");
      // The resender becomes the inviter of record, so a resend survives the
      // original inviter losing MANAGE_MEMBERS.
      expect(invite.InvitedByUserId.toString()).toBe(invitedByUserId);
      expect(campaignInviteRepository.update).toHaveBeenCalledWith(
        existingInvite,
      );
      expect(campaignInviteRepository.create).not.toHaveBeenCalled();
    });
  });

  describe("listInvites", () => {
    it("delegates to the repository", async () => {
      const invites: CampaignInvite[] = [];
      vi.mocked(campaignInviteRepository.listByCampaign).mockResolvedValue(
        invites,
      );

      await expect(service.listInvites(campaignId)).resolves.toBe(invites);
      expect(campaignInviteRepository.listByCampaign).toHaveBeenCalledWith(
        campaignId,
      );
    });
  });

  describe("revokeInvite", () => {
    it("throws NotFoundError when the invite does not exist", async () => {
      vi.mocked(campaignInviteRepository.findById).mockResolvedValue(null);

      await expect(
        service.revokeInvite(campaignId, "missing-invite"),
      ).rejects.toThrow(NotFoundError);
    });

    it("throws NotFoundError when the invite belongs to a different campaign", async () => {
      const invite = CampaignInvite.create({
        campaignId: "other-campaign",
        invitedUserId: invitedUser.Id,
        role: "PLAYER",
        tokenHash: "hash",
        invitedByUserId: UserId.create(),
        expiresAt: new Date(Date.now() + 60 * 60 * 1000),
      });
      vi.mocked(campaignInviteRepository.findById).mockResolvedValue(invite);

      await expect(
        service.revokeInvite(campaignId, invite.Id.toString()),
      ).rejects.toThrow(NotFoundError);
    });

    it("revokes a pending invite", async () => {
      const invite = CampaignInvite.create({
        campaignId,
        invitedUserId: invitedUser.Id,
        role: "PLAYER",
        tokenHash: "hash",
        invitedByUserId: UserId.create(),
        expiresAt: new Date(Date.now() + 60 * 60 * 1000),
      });
      vi.mocked(campaignInviteRepository.findById).mockResolvedValue(invite);

      await service.revokeInvite(campaignId, invite.Id.toString());

      expect(invite.Status).toBe("REVOKED");
      expect(campaignInviteRepository.update).toHaveBeenCalledWith(invite);
    });
  });

  describe("getInviteByToken", () => {
    it("returns null when no invite matches the token", async () => {
      vi.mocked(campaignInviteRepository.findByTokenHash).mockResolvedValue(
        null,
      );

      await expect(service.getInviteByToken("missing")).resolves.toBeNull();
    });

    it("returns null for an expired invite", async () => {
      const invite = CampaignInvite.create({
        campaignId,
        invitedUserId: invitedUser.Id,
        role: "PLAYER",
        tokenHash: "hash",
        invitedByUserId: UserId.create(),
        expiresAt: new Date(Date.now() - 1000),
      });
      vi.mocked(campaignInviteRepository.findByTokenHash).mockResolvedValue(
        invite,
      );

      await expect(service.getInviteByToken("token")).resolves.toBeNull();
    });

    describe("inviter checks", () => {
      let inviter: User;
      let invite: CampaignInvite;

      beforeEach(() => {
        inviter = User.create({
          email: "owner@example.com",
          password: "hashed-password-placeholder",
        });
        invite = CampaignInvite.create({
          campaignId,
          invitedUserId: invitedUser.Id,
          role: "PLAYER",
          tokenHash: "hash",
          invitedByUserId: inviter.Id,
          expiresAt: new Date(Date.now() + 60 * 60 * 1000),
        });
        vi.mocked(campaignInviteRepository.findByTokenHash).mockResolvedValue(
          invite,
        );
        vi.mocked(
          campaignMemberRepository.findByCampaignAndUser,
        ).mockResolvedValue(
          CampaignMember.create({
            campaignId,
            userId: inviter.Id,
            role: "OWNER",
          }),
        );
        vi.mocked(userRepository.findById).mockResolvedValue(inviter);
      });

      it("returns the invite when it is PENDING and the inviter can still invite", async () => {
        await expect(service.getInviteByToken("token")).resolves.toBe(invite);
        expect(
          campaignMemberRepository.findByCampaignAndUser,
        ).toHaveBeenCalledWith(campaignId, inviter.Id);
      });

      // Accepting it is refused, so the page must not offer it.
      it("returns null once the campaign is archived", async () => {
        const archived = Campaign.create({ name: "Over", description: "" });
        archived.archive();
        vi.mocked(campaignRepository.findById).mockResolvedValue(archived);

        await expect(service.getInviteByToken("token")).resolves.toBeNull();
      });

      it("returns null once the inviter is no longer a member", async () => {
        vi.mocked(
          campaignMemberRepository.findByCampaignAndUser,
        ).mockResolvedValue(null);

        await expect(service.getInviteByToken("token")).resolves.toBeNull();
      });

      it("returns null once the inviter lost MANAGE_MEMBERS", async () => {
        vi.mocked(
          campaignMemberRepository.findByCampaignAndUser,
        ).mockResolvedValue(
          CampaignMember.create({
            campaignId,
            userId: inviter.Id,
            role: "STORYTELLER",
          }),
        );

        await expect(service.getInviteByToken("token")).resolves.toBeNull();
      });

      it("returns null once the inviter is banned", async () => {
        inviter.ban();

        await expect(service.getInviteByToken("token")).resolves.toBeNull();
      });

      it("returns null once the inviter's account is gone", async () => {
        vi.mocked(userRepository.findById).mockResolvedValue(null);

        await expect(service.getInviteByToken("token")).resolves.toBeNull();
      });
    });
  });

  describe("acceptInvite", () => {
    function makeInvite(targetUserId: UserId = invitedUser.Id) {
      return CampaignInvite.create({
        campaignId,
        invitedUserId: targetUserId,
        role: "PLAYER",
        tokenHash: "hash",
        invitedByUserId: UserId.create(),
        expiresAt: new Date(Date.now() + 60 * 60 * 1000),
      });
    }

    it("throws NotFoundError when no invite matches the token", async () => {
      vi.mocked(campaignInviteRepository.findByTokenHash).mockResolvedValue(
        null,
      );

      await expect(
        service.acceptInvite("missing", invitedUser),
      ).rejects.toThrow(NotFoundError);
    });

    it("throws NotFoundError when the invite is expired", async () => {
      const invite = CampaignInvite.create({
        campaignId,
        invitedUserId: invitedUser.Id,
        role: "PLAYER",
        tokenHash: "hash",
        invitedByUserId: UserId.create(),
        expiresAt: new Date(Date.now() - 1000),
      });
      vi.mocked(campaignInviteRepository.findByTokenHash).mockResolvedValue(
        invite,
      );

      await expect(service.acceptInvite("token", invitedUser)).rejects.toThrow(
        NotFoundError,
      );
    });

    it("throws ForbiddenError when the current account isn't the invite's target", async () => {
      const invite = makeInvite();
      vi.mocked(campaignInviteRepository.findByTokenHash).mockResolvedValue(
        invite,
      );
      const someoneElse = User.create({
        email: "someone-else@example.com",
        password: "hashed-password-placeholder",
      });

      await expect(service.acceptInvite("token", someoneElse)).rejects.toThrow(
        ForbiddenError,
      );
      expect(
        campaignInviteRepository.acceptAndCreateMember,
      ).not.toHaveBeenCalled();
    });

    it("refuses an API token restricted to other campaigns", async () => {
      vi.mocked(campaignInviteRepository.findByTokenHash).mockResolvedValue(
        makeInvite(),
      );

      await expect(
        service.acceptInvite("token", invitedUser, ["some-other-campaign"]),
      ).rejects.toThrow(/restricted to other campaigns/);
      expect(
        campaignInviteRepository.acceptAndCreateMember,
      ).not.toHaveBeenCalled();
    });

    it("throws ValidationError when already a member", async () => {
      const invite = makeInvite();
      vi.mocked(campaignInviteRepository.findByTokenHash).mockResolvedValue(
        invite,
      );
      vi.mocked(
        campaignMemberRepository.findByCampaignAndUser,
      ).mockResolvedValue(
        CampaignMember.create({
          campaignId,
          userId: invitedUser.Id,
          role: "PLAYER",
        }),
      );

      await expect(service.acceptInvite("token", invitedUser)).rejects.toThrow(
        ValidationError,
      );
      expect(
        campaignInviteRepository.acceptAndCreateMember,
      ).not.toHaveBeenCalled();
    });

    it("delegates to acceptAndCreateMember on success", async () => {
      const invite = makeInvite();
      vi.mocked(campaignInviteRepository.findByTokenHash).mockResolvedValue(
        invite,
      );
      vi.mocked(
        campaignMemberRepository.findByCampaignAndUser,
      ).mockResolvedValue(null);
      const createdMember = CampaignMember.create({
        campaignId,
        userId: invitedUser.Id,
        role: "PLAYER",
      });
      vi.mocked(
        campaignInviteRepository.acceptAndCreateMember,
      ).mockResolvedValue(createdMember);

      const result = await service.acceptInvite("token", invitedUser);

      expect(result).toBe(createdMember);
      expect(
        campaignInviteRepository.acceptAndCreateMember,
      ).toHaveBeenCalledWith(invite.Id, expect.any(String), invitedUser.Id);
    });
  });
});
