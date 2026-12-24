import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  AdminAuditRepository,
  AuthenticationError,
  CampaignMember,
  CampaignMemberRepository,
  EmailChangeRequest,
  EmailChangeRequestRepository,
  NotFoundError,
  RateLimitError,
  User,
  UserId,
  UserRepository,
  UserRole,
  ValidationError,
} from "@campaignos/domain";
import { genSaltSync, hashSync } from "bcrypt-ts";

import { AccountService } from "./AccountService";
import type { AccountDeletionRepository } from "./AccountDeletionRepository";

const CURRENT_PASSWORD = "current-secret";

function makeUserRepository(): UserRepository & AccountDeletionRepository {
  const repository = {
    findById: vi.fn(),
    findByEmail: vi.fn(),
    existsByEmail: vi.fn(),
    create: vi.fn(),
    update: vi.fn(),
    updateProfile: vi.fn(),
    changePasswordIfCurrent: vi.fn().mockResolvedValue(true),
    registerFailedLogin: vi.fn(),
    claimReauthAttempt: vi
      .fn()
      .mockResolvedValue({ granted: true, lockedUntil: null }),
    clearReauthAttempts: vi.fn(),
    listPaginated: vi.fn(),
    demoteIfNotLastSysAdmin: vi.fn().mockResolvedValue(true),
    softDeleteIfNotLastSysAdmin: vi.fn().mockResolvedValue(true),
    listAbandonedArchivedCampaignIds: vi.fn().mockResolvedValue([]),
    // The real one is softDeleteIfNotLastSysAdmin plus the campaigns; routed
    // through that mock so the guard's outcome is stubbed in one place.
    softDeleteAccount: vi.fn(),
  };
  repository.softDeleteAccount.mockImplementation(async (entity: User) => ({
    deleted: await repository.softDeleteIfNotLastSysAdmin(entity),
    orphanedUploads: [],
  }));
  return repository;
}

function makeUser(): User {
  return User.create({
    email: "user@example.com",
    password: hashSync(CURRENT_PASSWORD, genSaltSync(10)),
  });
}

function makeCampaignMemberRepository(): CampaignMemberRepository {
  return {
    listByCampaign: vi.fn(),
    listByUser: vi.fn().mockResolvedValue([]),
    findByCampaignAndUser: vi.fn(),
    create: vi.fn(),
    update: vi.fn(),
    delete: vi.fn(),
    transferOwnership: vi.fn(),
  };
}

function makeAuditRepository(): AdminAuditRepository {
  return {
    record: vi.fn(),
    recordWithUserUpdate: vi.fn(),
    listPaginated: vi.fn(),
  };
}

function makeEmailChangeRepository(): EmailChangeRequestRepository {
  return {
    findByTokenHash: vi.fn().mockResolvedValue(null),
    findActiveByUserId: vi.fn().mockResolvedValue(null),
    create: vi.fn(),
    update: vi.fn(),
    useAndChangeEmail: vi.fn(),
    invalidateActiveForUser: vi.fn(),
  };
}

function makeEmailService() {
  return {
    sendCampaignInvite: vi.fn(),
    sendAdminInvite: vi.fn(),
    sendPasswordReset: vi.fn(),
    sendEmailChangeConfirmation: vi.fn(),
    sendEmailChangedNotice: vi.fn(),
  };
}

describe("AccountService", () => {
  let userRepository: UserRepository;
  let campaignMemberRepository: CampaignMemberRepository;
  let emailChangeRepository: EmailChangeRequestRepository;
  let emailService: ReturnType<typeof makeEmailService>;
  let auditRepository: AdminAuditRepository;
  let service: AccountService;
  let user: User;

  beforeEach(() => {
    userRepository = makeUserRepository();
    campaignMemberRepository = makeCampaignMemberRepository();
    emailChangeRepository = makeEmailChangeRepository();
    emailService = makeEmailService();
    auditRepository = makeAuditRepository();
    service = new AccountService(
      userRepository,
      campaignMemberRepository,
      emailChangeRepository,
      emailService,
      auditRepository,
    );
    user = makeUser();
    vi.mocked(userRepository.findById).mockResolvedValue(user);
    vi.mocked(userRepository.existsByEmail).mockResolvedValue(false);
  });

  // An avatar path is the one profile field that later drives an `unlink`:
  // uploadAvatar and removeAvatar both delete the file the *previous* value
  // named. Accepting any well-formed /uploads/ path therefore made this an
  // arbitrary-delete handle over the whole uploads volume — entity portraits,
  // note attachments, map images and other people's avatars are all paths a
  // campaign co-member can read out of ordinary queries.
  describe("updateProfile", () => {
    it("accepts an avatar in the account's own uploads directory", async () => {
      const own = `/uploads/${user.Id.toString()}/portrait.png`;

      await service.updateProfile(user.Id.toString(), { avatarUrl: own });

      expect(user.AvatarUrl).toBe(own);
      expect(userRepository.updateProfile).toHaveBeenCalledWith(user);
    });

    it("rejects an avatar path belonging to another record", async () => {
      await expect(
        service.updateProfile(user.Id.toString(), {
          avatarUrl: "/uploads/some-other-entity-id/portrait.png",
        }),
      ).rejects.toThrow(ValidationError);

      expect(user.AvatarUrl).toBeNull();
      expect(userRepository.updateProfile).not.toHaveBeenCalled();
    });

    // The uploads root itself is not any account's directory, and a bare
    // prefix match ("/uploads/<id>" with no separator) would let
    // `/uploads/<id>-other/x.png` pass as if it were owned.
    it("rejects a path that only shares a prefix with the owner's id", async () => {
      await expect(
        service.updateProfile(user.Id.toString(), {
          avatarUrl: `/uploads/${user.Id.toString()}-other/portrait.png`,
        }),
      ).rejects.toThrow(ValidationError);
    });

    it("still allows clearing the avatar", async () => {
      user.changeProfile({
        avatarUrl: `/uploads/${user.Id.toString()}/portrait.png`,
      });

      await service.updateProfile(user.Id.toString(), { avatarUrl: null });

      expect(user.AvatarUrl).toBeNull();
    });

    it("leaves the avatar untouched when the key is absent", async () => {
      const own = `/uploads/${user.Id.toString()}/portrait.png`;
      user.changeProfile({ avatarUrl: own });

      await service.updateProfile(user.Id.toString(), {
        displayName: "Renamed",
      });

      expect(user.AvatarUrl).toBe(own);
      expect(user.DisplayName).toBe("Renamed");
    });
  });

  describe("verifyCurrentPassword", () => {
    it("accepts the account's password", async () => {
      await expect(
        service.verifyCurrentPassword(user.Id.toString(), CURRENT_PASSWORD),
      ).resolves.toBeUndefined();
    });

    it("rejects anything else", async () => {
      await expect(
        service.verifyCurrentPassword(user.Id.toString(), "not-my-password"),
      ).rejects.toThrow(AuthenticationError);
    });
  });

  // Re-authentication has its own lockout. Every attempt is reserved under a
  // row lock before the compare and decided from that claim's result; a
  // wrong password still also counts toward login's lockout; and login's
  // lock — which anyone who knows the address can trip — never blocks a
  // signed-in owner from re-authenticating.
  describe("re-authentication lockout", () => {
    const attempts: Array<
      [
        string,
        (svc: AccountService, id: string, pw: string) => Promise<unknown>,
      ]
    > = [
      [
        "verifyCurrentPassword",
        (svc, id, pw) => svc.verifyCurrentPassword(id, pw),
      ],
      [
        "changePassword",
        (svc, id, pw) => svc.changePassword(id, pw, "a-brand-new-password"),
      ],
      [
        "requestEmailChange",
        (svc, id, pw) => svc.requestEmailChange(id, "new@example.com", pw),
      ],
      ["deleteMyAccount", (svc, id, pw) => svc.deleteMyAccount(id, pw)],
    ];

    for (const [name, attempt] of attempts) {
      it(`${name} counts a wrong password toward the login lockout`, async () => {
        await expect(
          attempt(service, user.Id.toString(), "not-my-password"),
        ).rejects.toThrow(AuthenticationError);

        expect(userRepository.claimReauthAttempt).toHaveBeenCalledWith(
          user.Id,
          expect.any(Number),
          expect.any(Number),
        );
        expect(userRepository.registerFailedLogin).toHaveBeenCalledWith(
          user.Id,
          expect.any(Number),
          expect.any(Number),
        );
        expect(userRepository.clearReauthAttempts).not.toHaveBeenCalled();
      });

      it(`${name} refuses when the re-auth claim is refused, even with the right password`, async () => {
        const lockedUntil = new Date(Date.now() + 60_000);
        vi.mocked(userRepository.claimReauthAttempt).mockResolvedValueOnce({
          granted: false,
          lockedUntil,
        });

        const error = await attempt(
          service,
          user.Id.toString(),
          CURRENT_PASSWORD,
        ).catch((caught: unknown) => caught);
        expect(error).toBeInstanceOf(RateLimitError);
        expect((error as RateLimitError).retryAfterMs).toBeGreaterThan(0);
        expect(userRepository.registerFailedLogin).not.toHaveBeenCalled();
        expect(userRepository.clearReauthAttempts).not.toHaveBeenCalled();
      });

      it(`${name} is not blocked by login's lockout`, async () => {
        for (let i = 0; i < 10; i += 1) user.registerFailedLogin(10, 60_000);
        expect(user.isLockedOut()).toBe(true);

        await expect(
          attempt(service, user.Id.toString(), CURRENT_PASSWORD),
        ).resolves.not.toThrow();
        expect(userRepository.clearReauthAttempts).toHaveBeenCalledWith(
          user.Id,
        );
      });
    }

    it("clears only the re-auth counter on a correct password", async () => {
      await service.verifyCurrentPassword(user.Id.toString(), CURRENT_PASSWORD);
      expect(userRepository.clearReauthAttempts).toHaveBeenCalledWith(user.Id);
      expect(userRepository.registerFailedLogin).not.toHaveBeenCalled();
      expect(userRepository.update).not.toHaveBeenCalled();
    });
  });

  describe("changePassword", () => {
    it("replaces the hash and persists the user", async () => {
      const previousHash = user.Password;

      const result = await service.changePassword(
        user.Id.toString(),
        CURRENT_PASSWORD,
        "brand-new-secret",
      );

      expect(result).toBe(user);
      expect(user.Password).not.toBe(previousHash);
      expect(userRepository.changePasswordIfCurrent).toHaveBeenCalledWith(
        user,
        previousHash,
      );
    });

    // The verified hash is the condition: a reset that landed during the
    // compares means the password checked here is no longer the account's.
    it("refuses to overwrite a password changed while it ran", async () => {
      vi.mocked(userRepository.changePasswordIfCurrent).mockResolvedValue(
        false,
      );

      await expect(
        service.changePassword(
          user.Id.toString(),
          CURRENT_PASSWORD,
          "brand-new-secret",
        ),
      ).rejects.toThrow(ValidationError);
      expect(
        emailChangeRepository.invalidateActiveForUser,
      ).not.toHaveBeenCalled();
    });

    it("retires a pending email change made under the old password", async () => {
      await service.changePassword(
        user.Id.toString(),
        CURRENT_PASSWORD,
        "brand-new-secret",
      );

      expect(
        emailChangeRepository.invalidateActiveForUser,
      ).toHaveBeenCalledWith(user.Id);
    });

    it("bumps sessionsValidFrom so older tokens stop being honoured", async () => {
      const before = user.SessionsValidFrom;

      await service.changePassword(
        user.Id.toString(),
        CURRENT_PASSWORD,
        "brand-new-secret",
      );

      expect(user.SessionsValidFrom.getTime()).toBeGreaterThanOrEqual(
        before.getTime(),
      );
    });

    it("rejects a wrong current password", async () => {
      await expect(
        service.changePassword(
          user.Id.toString(),
          "not-my-password",
          "brand-new-secret",
        ),
      ).rejects.toThrow(AuthenticationError);

      expect(userRepository.changePasswordIfCurrent).not.toHaveBeenCalled();
    });

    it("rejects a new password that fails the plaintext rules", async () => {
      await expect(
        service.changePassword(user.Id.toString(), CURRENT_PASSWORD, "short"),
      ).rejects.toThrow(ValidationError);

      expect(userRepository.changePasswordIfCurrent).not.toHaveBeenCalled();
    });

    // Otherwise the mutation would happily "succeed" while ending every
    // other session, which is a confusing way to change nothing.
    it("rejects reusing the current password", async () => {
      await expect(
        service.changePassword(
          user.Id.toString(),
          CURRENT_PASSWORD,
          CURRENT_PASSWORD,
        ),
      ).rejects.toThrow(ValidationError);

      expect(userRepository.changePasswordIfCurrent).not.toHaveBeenCalled();
    });

    it("rejects an unknown user id", async () => {
      vi.mocked(userRepository.findById).mockResolvedValue(null);

      await expect(
        service.changePassword(
          UserId.create().toString(),
          CURRENT_PASSWORD,
          "brand-new-secret",
        ),
      ).rejects.toThrow(NotFoundError);
    });
  });

  describe("deleteMyAccount", () => {
    it("soft-deletes and anonymizes the account", async () => {
      await service.deleteMyAccount(user.Id.toString(), CURRENT_PASSWORD);

      expect(user.isDeleted()).toBe(true);
      expect(user.DisplayName).toBe("Deleted user");
      expect(user.Email).toContain("@deleted.invalid");
      // Persisted through the last-SysAdmin guard, the same write deleteUser
      // uses, then logged.
      expect(userRepository.softDeleteIfNotLastSysAdmin).toHaveBeenCalledWith(
        user,
      );
      // Written inside the deletion's transaction, not recorded after it.
      expect(userRepository.softDeleteAccount).toHaveBeenCalledWith(
        user,
        [],
        expect.objectContaining({ Action: "DELETE_ACCOUNT" }),
      );
      expect(auditRepository.record).not.toHaveBeenCalled();
    });

    it("records the caller's IP on the audit row", async () => {
      await service.deleteMyAccount(
        user.Id.toString(),
        CURRENT_PASSWORD,
        "203.0.113.9",
      );

      expect(userRepository.softDeleteAccount).toHaveBeenCalledWith(
        user,
        [],
        expect.objectContaining({ Ip: "203.0.113.9" }),
      );
    });

    it("refuses when the caller is the last SysAdmin", async () => {
      vi.mocked(userRepository.softDeleteIfNotLastSysAdmin).mockResolvedValue(
        false,
      );

      await expect(
        service.deleteMyAccount(user.Id.toString(), CURRENT_PASSWORD),
      ).rejects.toThrow(/last SysAdmin/);
      expect(auditRepository.record).not.toHaveBeenCalled();
    });

    it("requires the current password", async () => {
      await expect(
        service.deleteMyAccount(user.Id.toString(), "not-my-password"),
      ).rejects.toThrow(AuthenticationError);

      expect(user.isDeleted()).toBe(false);
      expect(userRepository.update).not.toHaveBeenCalled();
    });

    // Otherwise deletion becomes a back door around "a campaign must always
    // have an owner", leaving a campaign nobody can administer.
    it("refuses while the caller solely owns a campaign", async () => {
      vi.mocked(campaignMemberRepository.listByUser).mockResolvedValue([
        CampaignMember.create({
          campaignId: "camp-1",
          userId: user.Id,
          role: "OWNER",
        }),
      ]);

      await expect(
        service.deleteMyAccount(user.Id.toString(), CURRENT_PASSWORD),
      ).rejects.toThrow(ValidationError);

      expect(user.isDeleted()).toBe(false);
    });

    // An archived campaign takes no new members and its ownership cannot be
    // handed on, so an owner who is its only member could never satisfy
    // "transfer first" and was locked out of deleting their account for good.
    it("deletes an archived campaign the caller alone was left in, with the account", async () => {
      vi.mocked(campaignMemberRepository.listByUser).mockResolvedValue([
        CampaignMember.create({
          campaignId: "camp-archived",
          userId: user.Id,
          role: "OWNER",
        }),
      ]);
      vi.mocked(
        userRepository.listAbandonedArchivedCampaignIds,
      ).mockResolvedValue(["camp-archived"]);

      await service.deleteMyAccount(user.Id.toString(), CURRENT_PASSWORD);

      expect(user.isDeleted()).toBe(true);
      expect(userRepository.softDeleteAccount).toHaveBeenCalledWith(
        user,
        ["camp-archived"],
        expect.objectContaining({ Action: "DELETE_ACCOUNT" }),
      );
    });

    it("still refuses while the caller owns another campaign beside an abandoned archived one", async () => {
      vi.mocked(campaignMemberRepository.listByUser).mockResolvedValue([
        CampaignMember.create({
          campaignId: "camp-archived",
          userId: user.Id,
          role: "OWNER",
        }),
        CampaignMember.create({
          campaignId: "camp-live",
          userId: user.Id,
          role: "OWNER",
        }),
      ]);
      vi.mocked(
        userRepository.listAbandonedArchivedCampaignIds,
      ).mockResolvedValue(["camp-archived"]);

      await expect(
        service.deleteMyAccount(user.Id.toString(), CURRENT_PASSWORD),
      ).rejects.toThrow(/own 1 campaign/);
      expect(userRepository.softDeleteAccount).not.toHaveBeenCalled();
      expect(user.isDeleted()).toBe(false);
    });

    it("removes the deleted campaigns' files, but only ones pinned to their records", async () => {
      const files = { delete: vi.fn().mockResolvedValue(undefined) };
      const withFiles = new AccountService(
        userRepository,
        campaignMemberRepository,
        makeEmailChangeRepository(),
        makeEmailService(),
        auditRepository,
        files,
      );
      vi.mocked(userRepository.softDeleteAccount).mockResolvedValue({
        deleted: true,
        orphanedUploads: [
          { url: "/uploads/ent-1/a.png", ownerIds: ["ent-1", "camp-archived"] },
          {
            url: "/uploads/camp-archived/map.png",
            ownerIds: ["map-1", "camp-archived"],
          },
          {
            url: "/uploads/someone-else/b.png",
            ownerIds: ["ent-2", "camp-archived"],
          },
        ],
      });

      await withFiles.deleteMyAccount(user.Id.toString(), CURRENT_PASSWORD);

      expect(files.delete).toHaveBeenCalledWith("/uploads/ent-1/a.png");
      expect(files.delete).toHaveBeenCalledWith(
        "/uploads/camp-archived/map.png",
      );
      expect(files.delete).not.toHaveBeenCalledWith(
        "/uploads/someone-else/b.png",
      );
    });

    it("allows deletion when the caller only holds non-owner roles", async () => {
      vi.mocked(campaignMemberRepository.listByUser).mockResolvedValue([
        CampaignMember.create({
          campaignId: "camp-1",
          userId: user.Id,
          role: "PLAYER",
        }),
      ]);

      await service.deleteMyAccount(user.Id.toString(), CURRENT_PASSWORD);

      expect(user.isDeleted()).toBe(true);
    });

    it("rejects an unknown user id", async () => {
      vi.mocked(userRepository.findById).mockResolvedValue(null);

      await expect(
        service.deleteMyAccount(UserId.create().toString(), CURRENT_PASSWORD),
      ).rejects.toThrow(NotFoundError);
    });
  });

  // Erasing an account erases its avatar file, not just the column.
  describe("avatar file on deletion", () => {
    let avatarFiles: { delete: ReturnType<typeof vi.fn> };

    beforeEach(() => {
      avatarFiles = { delete: vi.fn().mockResolvedValue(undefined) };
      service = new AccountService(
        userRepository,
        campaignMemberRepository,
        emailChangeRepository,
        emailService,
        auditRepository,
        avatarFiles,
      );
    });

    it("deletes the account's own avatar after a self-deletion", async () => {
      const url = `/uploads/${user.Id.toString()}/avatar.png`;
      user.changeProfile({ avatarUrl: url });

      await service.deleteMyAccount(user.Id.toString(), CURRENT_PASSWORD);

      expect(avatarFiles.delete).toHaveBeenCalledWith(url);
    });

    it("deletes the target's avatar after an admin deletion", async () => {
      const url = `/uploads/${user.Id.toString()}/avatar.png`;
      user.changeProfile({ avatarUrl: url });

      await service.deleteUser(user.Id.toString(), UserId.create().toString());

      expect(avatarFiles.delete).toHaveBeenCalledWith(url);
    });

    it("leaves the file alone when the deletion is refused", async () => {
      user.changeProfile({
        avatarUrl: `/uploads/${user.Id.toString()}/avatar.png`,
      });
      vi.mocked(userRepository.softDeleteIfNotLastSysAdmin).mockResolvedValue(
        false,
      );

      await expect(
        service.deleteMyAccount(user.Id.toString(), CURRENT_PASSWORD),
      ).rejects.toThrow(/last SysAdmin/);
      expect(avatarFiles.delete).not.toHaveBeenCalled();
    });

    it("still deletes the account when removing the file fails", async () => {
      user.changeProfile({
        avatarUrl: `/uploads/${user.Id.toString()}/avatar.png`,
      });
      avatarFiles.delete.mockRejectedValue(new Error("EACCES"));

      await service.deleteMyAccount(user.Id.toString(), CURRENT_PASSWORD);

      expect(user.isDeleted()).toBe(true);
    });
  });

  describe("deleteUser", () => {
    // Every deletion — admin or not — now persists through the role-aware
    // transactional guard (softDeleteIfNotLastSysAdmin), which gates only when
    // the target's fresh role is SYSADMIN; the audit row is recorded
    // separately, exactly like the SysAdmin demotion path.
    it("soft-deletes without needing the target's password", async () => {
      await service.deleteUser(user.Id.toString(), UserId.create().toString());

      expect(user.isDeleted()).toBe(true);
      expect(userRepository.softDeleteIfNotLastSysAdmin).toHaveBeenCalledWith(
        user,
      );
      expect(userRepository.softDeleteAccount).toHaveBeenCalledWith(
        expect.anything(),
        [],
        expect.objectContaining({ Action: "DELETE_USER" }),
      );
      expect(auditRepository.record).not.toHaveBeenCalled();
      expect(auditRepository.recordWithUserUpdate).not.toHaveBeenCalled();
    });

    // Regression guard: deleting an ordinary user must not route through the
    // count-only demoteIfNotLastSysAdmin (which refuses whenever a single
    // admin exists and would have blocked deleting any normal account on a
    // solo-admin deployment). It must use the role-aware soft-delete guard.
    it("deletes an ordinary user via the role-aware guard, not the count-only demote", async () => {
      await service.deleteUser(user.Id.toString(), UserId.create().toString());

      expect(userRepository.softDeleteIfNotLastSysAdmin).toHaveBeenCalledWith(
        user,
      );
      expect(userRepository.demoteIfNotLastSysAdmin).not.toHaveBeenCalled();
    });

    // The heart of the race fix: a user whose in-memory row still reads as a
    // plain USER (isSysAdmin() === false) — e.g. one concurrently promoted to
    // the last SysAdmin after this request read them — must still be gated by
    // the transactional guard. The old branch on isSysAdmin() would have sent
    // this exact case down an unguarded soft-delete and erased the last admin;
    // now a false from the guard rejects it regardless of the stale flag.
    it("rejects deletion when the guard refuses, even if isSysAdmin() reads false", async () => {
      expect(user.isSysAdmin()).toBe(false);
      vi.mocked(userRepository.softDeleteIfNotLastSysAdmin).mockResolvedValue(
        false,
      );

      await expect(
        service.deleteUser(user.Id.toString(), UserId.create().toString()),
      ).rejects.toThrow(ValidationError);

      expect(auditRepository.record).not.toHaveBeenCalled();
      expect(auditRepository.recordWithUserUpdate).not.toHaveBeenCalled();
    });

    it("applies the same sole-owner blocker", async () => {
      vi.mocked(campaignMemberRepository.listByUser).mockResolvedValue([
        CampaignMember.create({
          campaignId: "camp-1",
          userId: user.Id,
          role: "OWNER",
        }),
      ]);

      await expect(
        service.deleteUser(user.Id.toString(), UserId.create().toString()),
      ).rejects.toThrow(ValidationError);
    });

    // Self-deletion here would strip an admin's own access outside the
    // demotion handoff, and is the quickest route to removing the last one.
    it("refuses to delete your own account", async () => {
      await expect(
        service.deleteUser(user.Id.toString(), user.Id.toString()),
      ).rejects.toThrow(ValidationError);

      expect(user.isDeleted()).toBe(false);
      expect(auditRepository.recordWithUserUpdate).not.toHaveBeenCalled();
    });

    // Deleting a SysAdmin drops them from the admin pool; it must honour the
    // same last-admin invariant demotion does, so the platform can't be left
    // with zero admins.
    it("rejects deleting the last SysAdmin", async () => {
      const admin = User.create({
        email: "admin@example.com",
        password: hashSync(CURRENT_PASSWORD, genSaltSync(10)),
        role: UserRole.SYSADMIN,
      });
      vi.mocked(userRepository.findById).mockResolvedValue(admin);
      // The transactional guard reports it was the last one.
      vi.mocked(userRepository.softDeleteIfNotLastSysAdmin).mockResolvedValue(
        false,
      );

      await expect(
        service.deleteUser(admin.Id.toString(), UserId.create().toString()),
      ).rejects.toThrow(ValidationError);

      expect(auditRepository.record).not.toHaveBeenCalled();
      expect(auditRepository.recordWithUserUpdate).not.toHaveBeenCalled();
    });

    it("deletes a SysAdmin when another admin remains", async () => {
      const admin = User.create({
        email: "admin@example.com",
        password: hashSync(CURRENT_PASSWORD, genSaltSync(10)),
        role: UserRole.SYSADMIN,
      });
      vi.mocked(userRepository.findById).mockResolvedValue(admin);
      vi.mocked(userRepository.softDeleteIfNotLastSysAdmin).mockResolvedValue(
        true,
      );

      await service.deleteUser(admin.Id.toString(), UserId.create().toString());

      expect(admin.isDeleted()).toBe(true);
      // Persisted through the transactional count-and-write, not the plain
      // recordWithUserUpdate the non-admin path uses.
      expect(userRepository.softDeleteIfNotLastSysAdmin).toHaveBeenCalledWith(
        admin,
      );
      expect(userRepository.softDeleteAccount).toHaveBeenCalledWith(
        expect.anything(),
        [],
        expect.objectContaining({ Action: "DELETE_USER" }),
      );
      expect(auditRepository.record).not.toHaveBeenCalled();
    });
  });

  describe("requestEmailChange", () => {
    const NEW_EMAIL = "new@example.com";

    // The whole point of the round trip: nothing moves until the link in
    // the new inbox is followed.
    it("does not change the address yet", async () => {
      await service.requestEmailChange(
        user.Id.toString(),
        NEW_EMAIL,
        CURRENT_PASSWORD,
      );

      expect(user.Email).toBe("user@example.com");
      expect(userRepository.update).not.toHaveBeenCalled();
    });

    it("retires the new request and mails nothing when the password changed meanwhile", async () => {
      const afterReset = User.create({
        email: "user@example.com",
        password: "another-hash-placeholder-entirely",
      });
      vi.mocked(userRepository.findById)
        .mockResolvedValueOnce(user)
        .mockResolvedValueOnce(afterReset);

      await expect(
        service.requestEmailChange(
          user.Id.toString(),
          NEW_EMAIL,
          CURRENT_PASSWORD,
        ),
      ).rejects.toThrow("changed while this request ran");
      expect(
        emailChangeRepository.invalidateActiveForUser,
      ).toHaveBeenCalledWith(user.Id);
      expect(emailService.sendEmailChangeConfirmation).not.toHaveBeenCalled();
    });

    it("mails the confirmation to the new address and a notice to the old", async () => {
      await service.requestEmailChange(
        user.Id.toString(),
        NEW_EMAIL,
        CURRENT_PASSWORD,
      );

      expect(emailService.sendEmailChangeConfirmation).toHaveBeenCalledWith(
        expect.objectContaining({ to: NEW_EMAIL }),
      );
      expect(emailService.sendEmailChangedNotice).toHaveBeenCalledWith(
        expect.objectContaining({
          to: "user@example.com",
          newEmail: NEW_EMAIL,
        }),
      );
    });

    it("stores only a hash, never the raw token", async () => {
      await service.requestEmailChange(
        user.Id.toString(),
        NEW_EMAIL,
        CURRENT_PASSWORD,
      );

      const created = vi.mocked(emailChangeRepository.create).mock
        .calls[0][0] as EmailChangeRequest;
      const { confirmUrl } = vi.mocked(emailService.sendEmailChangeConfirmation)
        .mock.calls[0][0];

      expect(created.TokenHash).toHaveLength(64);
      expect(confirmUrl).not.toContain(created.TokenHash);
      // In the fragment, so it never reaches an access log.
      expect(confirmUrl).toMatch(/\/confirm-email#[^/]+$/);
    });

    it("requires the current password", async () => {
      await expect(
        service.requestEmailChange(
          user.Id.toString(),
          NEW_EMAIL,
          "not-my-password",
        ),
      ).rejects.toThrow(AuthenticationError);

      expect(emailChangeRepository.create).not.toHaveBeenCalled();
    });

    // An early existence check could only ever be best-effort (the address
    // may be claimed before confirmation, so the unique constraint inside
    // useAndChangeEmail decides regardless) — while its distinct error made
    // this an account-existence oracle for any logged-in caller, one address
    // per request. The flow now proceeds identically either way and the
    // collision surfaces at confirmation.
    it("does not probe whether the address is already taken", async () => {
      vi.mocked(userRepository.existsByEmail).mockResolvedValue(true);

      await expect(
        service.requestEmailChange(
          user.Id.toString(),
          NEW_EMAIL,
          CURRENT_PASSWORD,
        ),
      ).resolves.toBeUndefined();

      expect(userRepository.existsByEmail).not.toHaveBeenCalled();
      expect(emailChangeRepository.create).toHaveBeenCalled();
    });

    it("rejects changing to the address already on the account", async () => {
      await expect(
        service.requestEmailChange(
          user.Id.toString(),
          "user@example.com",
          CURRENT_PASSWORD,
        ),
      ).rejects.toThrow(ValidationError);
    });

    // Otherwise re-requesting would leave several live links alive, each
    // pointing at a different address.
    it("reissues onto the existing live request instead of adding one", async () => {
      const existing = EmailChangeRequest.create({
        userId: user.Id,
        newEmail: "older@example.com",
        tokenHash: "old-hash",
        expiresAt: new Date(Date.now() + 60_000),
      });
      vi.mocked(emailChangeRepository.findActiveByUserId).mockResolvedValue(
        existing,
      );

      await service.requestEmailChange(
        user.Id.toString(),
        NEW_EMAIL,
        CURRENT_PASSWORD,
      );

      expect(emailChangeRepository.create).not.toHaveBeenCalled();
      expect(emailChangeRepository.update).toHaveBeenCalledWith(existing);
      expect(existing.NewEmail).toBe(NEW_EMAIL);
      expect(existing.TokenHash).not.toBe("old-hash");
    });
  });

  describe("confirmEmailChange", () => {
    it("rejects an unknown token", async () => {
      await expect(service.confirmEmailChange("nope")).rejects.toThrow(
        ValidationError,
      );
      expect(emailChangeRepository.useAndChangeEmail).not.toHaveBeenCalled();
    });

    it("rejects an expired request", async () => {
      vi.mocked(emailChangeRepository.findByTokenHash).mockResolvedValue(
        EmailChangeRequest.create({
          userId: user.Id,
          newEmail: "new@example.com",
          tokenHash: "hash",
          expiresAt: new Date(Date.now() - 1),
        }),
      );

      await expect(service.confirmEmailChange("token")).rejects.toThrow(
        ValidationError,
      );
      expect(emailChangeRepository.useAndChangeEmail).not.toHaveBeenCalled();
    });

    // The swap and the used-flag belong in one transaction, so the service
    // only delegates rather than doing a read-then-write itself.
    it("delegates a valid request to the transactional repository method", async () => {
      const request = EmailChangeRequest.create({
        userId: user.Id,
        newEmail: "new@example.com",
        tokenHash: "hash",
        expiresAt: new Date(Date.now() + 60_000),
      });
      vi.mocked(emailChangeRepository.findByTokenHash).mockResolvedValue(
        request,
      );

      await expect(service.confirmEmailChange("token")).resolves.toBe(
        user.Id.toString(),
      );

      expect(emailChangeRepository.useAndChangeEmail).toHaveBeenCalledWith(
        request.Id,
        request.TokenHash,
      );
    });
  });
});
