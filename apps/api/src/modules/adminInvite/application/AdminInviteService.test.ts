import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  AdminAuditRepository,
  AdminInvite,
  AdminInviteRepository,
  NotFoundError,
  User,
  UserId,
  UserRole,
  UserRepository,
  ValidationError,
} from "@campaignos/domain";
import { AdminInviteService } from "./AdminInviteService";
import { EmailService } from "../../campaignInvite/application/EmailService";

function makeAuditRepository(): AdminAuditRepository {
  return {
    record: vi.fn(),
    recordWithUserUpdate: vi.fn(),
    listPaginated: vi.fn(),
  };
}

function makeAdminInviteRepository(): AdminInviteRepository {
  return {
    findById: vi.fn(),
    findByTokenHash: vi.fn(),
    findPendingByEmail: vi.fn(),
    listAll: vi.fn(),
    create: vi.fn(),
    update: vi.fn(),
    acceptAndCreateUser: vi.fn(),
  };
}

function makeUserRepository(): UserRepository {
  return {
    findById: vi.fn(),
    findByEmail: vi.fn(),
    existsByEmail: vi.fn(),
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

const invitedByUserId = UserId.create().toString();

describe("AdminInviteService", () => {
  let adminInviteRepository: AdminInviteRepository;
  let userRepository: UserRepository;
  let emailService: EmailService;
  let auditRepository: AdminAuditRepository;
  let service: AdminInviteService;

  beforeEach(() => {
    adminInviteRepository = makeAdminInviteRepository();
    userRepository = makeUserRepository();
    emailService = makeEmailService();
    auditRepository = makeAuditRepository();
    service = new AdminInviteService(
      adminInviteRepository,
      userRepository,
      emailService,
      auditRepository,
    );

    vi.mocked(userRepository.existsByEmail).mockResolvedValue(false);
    vi.mocked(adminInviteRepository.findPendingByEmail).mockResolvedValue(null);
  });

  describe("createInvite", () => {
    it("rejects when an account with that email already exists", async () => {
      vi.mocked(userRepository.existsByEmail).mockResolvedValue(true);

      await expect(
        service.createInvite({ email: "taken@example.com" }, invitedByUserId),
      ).rejects.toThrow(ValidationError);
      expect(adminInviteRepository.create).not.toHaveBeenCalled();
    });

    it("creates a new PENDING invite and sends the email", async () => {
      const invite = await service.createInvite(
        { email: "invitee@example.com" },
        invitedByUserId,
      );

      expect(invite.Email).toBe("invitee@example.com");
      // The audit row rides the invite's own write, in one transaction.
      expect(adminInviteRepository.create).toHaveBeenCalledWith(
        invite,
        expect.objectContaining({
          Action: "CREATE_ADMIN_INVITE",
          TargetId: invite.Id.toString(),
          // No address: it is encrypted everywhere else it is stored.
          Metadata: null,
        }),
      );
      expect(emailService.sendAdminInvite).toHaveBeenCalledWith(
        expect.objectContaining({
          to: "invitee@example.com",
          // In the fragment, so it never reaches an access log.
          acceptUrl: expect.stringMatching(/\/register#[^/]+$/),
        }),
      );
    });

    it("reissues an existing PENDING invite for the same email instead of creating a duplicate", async () => {
      const existing = AdminInvite.create({
        email: "invitee@example.com",
        tokenHash: "old-hash",
        invitedByUserId: UserId.create(),
        expiresAt: new Date(Date.now() + 60 * 60 * 1000),
      });
      vi.mocked(adminInviteRepository.findPendingByEmail).mockResolvedValue(
        existing,
      );

      const invite = await service.createInvite(
        { email: "invitee@example.com" },
        invitedByUserId,
      );

      expect(invite).toBe(existing);
      // The resender becomes the inviter of record, so a resend survives the
      // original inviter being demoted, banned or deleted.
      expect(invite.InvitedByUserId.toString()).toBe(invitedByUserId);
      expect(adminInviteRepository.update).toHaveBeenCalledWith(
        existing,
        expect.objectContaining({ Action: "CREATE_ADMIN_INVITE" }),
      );
      expect(adminInviteRepository.create).not.toHaveBeenCalled();
    });
  });

  describe("listInvites", () => {
    it("delegates to the repository", async () => {
      await service.listInvites();

      expect(adminInviteRepository.listAll).toHaveBeenCalled();
    });
  });

  describe("revokeInvite", () => {
    it("throws NotFoundError when the invite doesn't exist", async () => {
      vi.mocked(adminInviteRepository.findById).mockResolvedValue(null);

      await expect(
        service.revokeInvite("missing-id", UserId.create().toString()),
      ).rejects.toThrow(NotFoundError);
    });

    it("revokes a pending invite", async () => {
      const invite = AdminInvite.create({
        email: "invitee@example.com",
        tokenHash: "hash",
        invitedByUserId: UserId.create(),
        expiresAt: new Date(Date.now() + 60 * 60 * 1000),
      });
      vi.mocked(adminInviteRepository.findById).mockResolvedValue(invite);

      await service.revokeInvite(
        invite.Id.toString(),
        UserId.create().toString(),
      );

      expect(adminInviteRepository.update).toHaveBeenCalledWith(
        invite,
        expect.objectContaining({ Action: "REVOKE_ADMIN_INVITE" }),
      );
    });
  });

  describe("getInviteByToken", () => {
    it("returns null when no invite matches", async () => {
      vi.mocked(adminInviteRepository.findByTokenHash).mockResolvedValue(null);

      await expect(service.getInviteByToken("bogus")).resolves.toBeNull();
    });

    it("returns null for a non-pending invite", async () => {
      const invite = AdminInvite.create({
        email: "invitee@example.com",
        tokenHash: "hash",
        invitedByUserId: UserId.create(),
        expiresAt: new Date(Date.now() - 1000),
      });
      vi.mocked(adminInviteRepository.findByTokenHash).mockResolvedValue(
        invite,
      );

      await expect(service.getInviteByToken("token")).resolves.toBeNull();
    });

    describe("inviter checks", () => {
      let inviter: User;
      let invite: AdminInvite;

      beforeEach(() => {
        inviter = User.create({
          email: "admin@example.com",
          password: "hashed-password-placeholder",
          role: UserRole.SYSADMIN,
        });
        invite = AdminInvite.create({
          email: "invitee@example.com",
          tokenHash: "hash",
          invitedByUserId: inviter.Id,
          expiresAt: new Date(Date.now() + 60 * 60 * 1000),
        });
        vi.mocked(adminInviteRepository.findByTokenHash).mockResolvedValue(
          invite,
        );
        vi.mocked(userRepository.findById).mockResolvedValue(inviter);
      });

      it("returns the invite when pending and the inviter is an active SysAdmin", async () => {
        await expect(service.getInviteByToken("token")).resolves.toBe(invite);
        expect(userRepository.findById).toHaveBeenCalledWith(inviter.Id);
      });

      it("returns null once the inviter was demoted", async () => {
        inviter.demoteToUser();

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

      it("returns null once the inviter's account is deleted", async () => {
        inviter.markDeleted();

        await expect(service.getInviteByToken("token")).resolves.toBeNull();
      });
    });
  });
});
