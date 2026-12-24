import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  AdminAuditRepository,
  NotFoundError,
  User,
  UserId,
  UserRepository,
  UserRole,
  ValidationError,
} from "@campaignos/domain";
import { AdminUserService } from "./AdminUserService";

function makeAuditRepository(): AdminAuditRepository {
  return {
    record: vi.fn(),
    recordWithUserUpdate: vi.fn().mockResolvedValue(true),
    listPaginated: vi.fn(),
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
    demoteIfNotLastSysAdmin: vi.fn(),
    softDeleteIfNotLastSysAdmin: vi.fn(),
  };
}

describe("AdminUserService", () => {
  let userRepository: UserRepository;
  let auditRepository: AdminAuditRepository;
  let service: AdminUserService;

  beforeEach(() => {
    userRepository = makeUserRepository();
    auditRepository = makeAuditRepository();
    service = new AdminUserService(userRepository, auditRepository);
  });

  describe("listUsers", () => {
    it("delegates to the repository", async () => {
      const page = { users: [], hasMore: false };
      vi.mocked(userRepository.listPaginated).mockResolvedValue(page);

      await expect(service.listUsers(null, 30)).resolves.toBe(page);
      expect(userRepository.listPaginated).toHaveBeenCalledWith(null, 30, null);
    });
  });

  describe("banUser", () => {
    it("refuses to ban the last active SysAdmin", async () => {
      const user = User.create({
        email: "admin@example.com",
        password: "secret1-long-enough",
      });
      user.promoteToSysAdmin();
      vi.mocked(userRepository.findById).mockResolvedValue(user);
      vi.mocked(auditRepository.recordWithUserUpdate).mockResolvedValue(false);

      await expect(
        service.banUser(user.Id.toString(), UserId.create().toString()),
      ).rejects.toThrow("You cannot ban the last SysAdmin");
      expect(auditRepository.recordWithUserUpdate).toHaveBeenCalledWith(
        user,
        expect.anything(),
        { guardLastActiveSysAdmin: true },
      );
    });

    it("rejects banning your own account", async () => {
      const userId = UserId.create().toString();

      await expect(service.banUser(userId, userId)).rejects.toThrow(
        ValidationError,
      );
      expect(userRepository.findById).not.toHaveBeenCalled();
    });

    it("throws NotFoundError when the user doesn't exist", async () => {
      vi.mocked(userRepository.findById).mockResolvedValue(null);

      await expect(
        service.banUser(UserId.create().toString(), UserId.create().toString()),
      ).rejects.toThrow(NotFoundError);
    });

    it("bans an existing user", async () => {
      const user = User.create({
        email: "user@example.com",
        password: "secret1-long-enough",
      });
      vi.mocked(userRepository.findById).mockResolvedValue(user);

      const banned = await service.banUser(
        user.Id.toString(),
        UserId.create().toString(),
      );

      expect(banned.isBanned()).toBe(true);
      expect(auditRepository.recordWithUserUpdate).toHaveBeenCalledWith(
        user,
        expect.anything(),
        expect.anything(),
      );
    });
  });

  describe("unbanUser", () => {
    it("unbans an existing user", async () => {
      const user = User.create({
        email: "user@example.com",
        password: "secret1-long-enough",
      });
      user.ban();
      vi.mocked(userRepository.findById).mockResolvedValue(user);

      const unbanned = await service.unbanUser(
        user.Id.toString(),
        UserId.create().toString(),
      );

      expect(unbanned.isBanned()).toBe(false);
      expect(auditRepository.recordWithUserUpdate).toHaveBeenCalledWith(
        user,
        expect.anything(),
        expect.anything(),
      );
    });

    it("throws NotFoundError when the user doesn't exist", async () => {
      vi.mocked(userRepository.findById).mockResolvedValue(null);

      await expect(
        service.unbanUser(
          UserId.create().toString(),
          UserId.create().toString(),
        ),
      ).rejects.toThrow(NotFoundError);
    });
  });

  describe("promoteToSysAdmin", () => {
    it("promotes an existing user", async () => {
      const user = User.create({
        email: "user@example.com",
        password: "secret1-long-enough",
      });
      vi.mocked(userRepository.findById).mockResolvedValue(user);

      const promoted = await service.promoteToSysAdmin(
        user.Id.toString(),
        UserId.create().toString(),
      );

      expect(promoted.isSysAdmin()).toBe(true);
      expect(auditRepository.recordWithUserUpdate).toHaveBeenCalledWith(
        user,
        expect.anything(),
        expect.anything(),
      );
    });

    it("throws NotFoundError when the user doesn't exist", async () => {
      vi.mocked(userRepository.findById).mockResolvedValue(null);

      await expect(
        service.promoteToSysAdmin(
          UserId.create().toString(),
          UserId.create().toString(),
        ),
      ).rejects.toThrow(NotFoundError);
    });
  });

  describe("demoteFromSysAdmin", () => {
    function makeAdmin(): User {
      return User.create({
        email: "admin@example.com",
        password: "secret1-long-enough",
        role: UserRole.SYSADMIN,
      });
    }

    it("demotes a SysAdmin when another one remains", async () => {
      const user = makeAdmin();
      vi.mocked(userRepository.findById).mockResolvedValue(user);
      const actor = UserId.create().toString();

      const demoted = await service.demoteFromSysAdmin(
        user.Id.toString(),
        actor,
      );

      expect(demoted.isSysAdmin()).toBe(false);
      // The role write, the last-admin guard and the audit row go through
      // one atomic call — a separate audit insert left the demotion
      // unaudited when that second write failed.
      expect(auditRepository.recordWithUserUpdate).toHaveBeenCalledWith(
        user,
        expect.objectContaining({ Action: "DEMOTE_FROM_SYSADMIN" }),
        { guardLastActiveSysAdmin: true },
      );
      expect(auditRepository.record).not.toHaveBeenCalled();
    });

    // The count and the write happen together in the repository, so the
    // service only sees the refusal — which is the point: a count read here
    // would let two concurrent demotes both succeed and leave zero admins.
    it("rejects demoting the last SysAdmin", async () => {
      const user = makeAdmin();
      vi.mocked(userRepository.findById).mockResolvedValue(user);
      vi.mocked(auditRepository.recordWithUserUpdate).mockResolvedValue(false);

      await expect(
        service.demoteFromSysAdmin(
          user.Id.toString(),
          UserId.create().toString(),
        ),
      ).rejects.toThrow(ValidationError);
    });

    it("rejects demoting a user who isn't a SysAdmin", async () => {
      const user = User.create({
        email: "user@example.com",
        password: "secret1-long-enough",
      });
      vi.mocked(userRepository.findById).mockResolvedValue(user);

      await expect(
        service.demoteFromSysAdmin(
          user.Id.toString(),
          UserId.create().toString(),
        ),
      ).rejects.toThrow(ValidationError);
      expect(auditRepository.recordWithUserUpdate).not.toHaveBeenCalled();
    });

    // Deliberately allowed, unlike self-ban: stepping down is how a handoff
    // ends, and the last-SysAdmin check already prevents a lockout.
    it("allows a SysAdmin to demote themselves", async () => {
      const user = makeAdmin();
      vi.mocked(userRepository.findById).mockResolvedValue(user);
      await expect(
        service.demoteFromSysAdmin(
          user.Id.toString(),
          UserId.create().toString(),
        ),
      ).resolves.toBeDefined();
    });

    it("throws NotFoundError when the user doesn't exist", async () => {
      vi.mocked(userRepository.findById).mockResolvedValue(null);

      await expect(
        service.demoteFromSysAdmin(
          UserId.create().toString(),
          UserId.create().toString(),
        ),
      ).rejects.toThrow(NotFoundError);
    });
  });
});
