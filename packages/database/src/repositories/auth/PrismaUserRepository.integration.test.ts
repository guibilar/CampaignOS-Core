import { afterEach, describe, expect, it } from "vitest";
import { randomUUID } from "node:crypto";
import { AdminAuditEntry, User, UserId } from "@campaignos/domain";
import { prisma } from "../../client";
import { PrismaUserRepository } from "./PrismaUserRepository";

const repository = new PrismaUserRepository();
const createdIds: string[] = [];

function uniqueEmail(): string {
  return `test-${randomUUID()}@example.com`;
}

afterEach(async () => {
  if (createdIds.length > 0) {
    await prisma.user.deleteMany({ where: { id: { in: createdIds } } });
    createdIds.length = 0;
  }
});

describe("PrismaUserRepository", () => {
  it("creates a user and finds it by id", async () => {
    const user = User.create({
      email: uniqueEmail(),
      password: "secret1-long-enough",
    });
    createdIds.push(user.Id.toString());

    await repository.create(user);
    const found = await repository.findById(user.Id);

    expect(found).not.toBeNull();
    expect(found?.Id.equals(user.Id)).toBe(true);
    expect(found?.Email).toBe(user.Email);
  });

  it("returns null when the user does not exist", async () => {
    const found = await repository.findById(UserId.create());

    expect(found).toBeNull();
  });

  it("finds a user by email", async () => {
    const email = uniqueEmail();
    const user = User.create({ email, password: "secret1-long-enough" });
    createdIds.push(user.Id.toString());
    await repository.create(user);

    const found = await repository.findByEmail(email);

    expect(found?.Id.equals(user.Id)).toBe(true);
  });

  it("reports whether an email already exists", async () => {
    const email = uniqueEmail();
    const user = User.create({ email, password: "secret1-long-enough" });
    createdIds.push(user.Id.toString());
    await repository.create(user);

    await expect(repository.existsByEmail(email)).resolves.toBe(true);
    await expect(repository.existsByEmail(uniqueEmail())).resolves.toBe(false);
  });

  it("finds a user by CampaignOS number", async () => {
    const user = User.create({
      email: uniqueEmail(),
      password: "secret1-long-enough",
    });
    createdIds.push(user.Id.toString());
    await repository.create(user);

    const found = await repository.findByCampaignOsNumber(
      user.CampaignOsNumber,
    );

    expect(found?.Id.equals(user.Id)).toBe(true);
  });

  it("reports whether a CampaignOS number already exists", async () => {
    const user = User.create({
      email: uniqueEmail(),
      password: "secret1-long-enough",
    });
    createdIds.push(user.Id.toString());
    await repository.create(user);

    await expect(
      repository.existsByCampaignOsNumber(user.CampaignOsNumber),
    ).resolves.toBe(true);
    await expect(
      repository.existsByCampaignOsNumber("999999999"),
    ).resolves.toBe(false);
  });

  it("updates a user's email", async () => {
    const user = User.create({
      email: uniqueEmail(),
      password: "secret1-long-enough",
    });
    createdIds.push(user.Id.toString());
    await repository.create(user);

    user.changeEmail(uniqueEmail());
    await repository.update(user);

    const found = await repository.findById(user.Id);
    expect(found?.Email).toBe(user.Email);
  });

  it("persists ban/unban and SysAdmin promotion", async () => {
    const user = User.create({
      email: uniqueEmail(),
      password: "secret1-long-enough",
    });
    createdIds.push(user.Id.toString());
    await repository.create(user);

    user.ban();
    user.promoteToSysAdmin();
    await repository.update(user);

    const found = await repository.findById(user.Id);
    expect(found?.isBanned()).toBe(true);
    expect(found?.isSysAdmin()).toBe(true);
  });

  describe("last-SysAdmin guards", () => {
    async function createAdmin(banned: boolean): Promise<User> {
      const user = User.create({
        email: uniqueEmail(),
        password: "secret1-long-enough",
      });
      user.promoteToSysAdmin();
      if (banned) user.ban();
      createdIds.push(user.Id.toString());
      await repository.create(user);
      return user;
    }

    // The guard counts active admins across the whole shared table, which a
    // seeded local database (bootstrap:admin) or a concurrently running suite
    // can add to. The two "while one remains" cases hold however many other
    // admins exist; the refusal can only be observed when none do, so it is
    // skipped otherwise. PrismaUserRepository.sysAdminGuard.test.ts covers the
    // refusal deterministically against a fake transaction.
    it("lets a banned SysAdmin be demoted while one active admin remains", async () => {
      await createAdmin(false);
      const banned = await createAdmin(true);

      banned.demoteToUser();

      await expect(repository.demoteIfNotLastSysAdmin(banned)).resolves.toBe(
        true,
      );
      const found = await repository.findById(banned.Id);
      expect(found?.isSysAdmin()).toBe(false);
    });

    it("lets a banned SysAdmin be deleted while one active admin remains", async () => {
      await createAdmin(false);
      const banned = await createAdmin(true);

      banned.demoteToUser();
      banned.markDeleted();

      await expect(
        repository.softDeleteIfNotLastSysAdmin(banned),
      ).resolves.toBe(true);
    });

    it("still refuses to demote the last active SysAdmin", async (context) => {
      const otherActiveAdmins = (excludeId?: string) =>
        prisma.user.count({
          where: {
            role: "SYSADMIN",
            deletedAt: null,
            bannedAt: null,
            ...(excludeId ? { id: { not: excludeId } } : {}),
          },
        });
      if ((await otherActiveAdmins()) > 0) {
        context.skip("another active SysAdmin exists in this database");
      }
      const active = await createAdmin(false);
      await createAdmin(true);

      active.demoteToUser();

      const demoted = await repository.demoteIfNotLastSysAdmin(active);
      // A suite running alongside may have created an active admin between
      // the check above and the guard's own count; the guard was then right
      // to allow it, and there is nothing this run can assert.
      if (demoted && (await otherActiveAdmins(active.Id.toString())) > 0) {
        context.skip("another active SysAdmin appeared mid-test");
      }
      expect(demoted).toBe(false);
    });
  });

  describe("listPaginated", () => {
    it("pages newest-first and reports hasMore", async () => {
      // The table is shared with every other integration test (and other
      // packages' suites running in parallel), so a first page taken from
      // "now" is whatever was inserted most recently by anyone. Pin this
      // test's three rows to a private, far-future window and page from a
      // cursor just above it: the page can then only contain these rows,
      // and the newest-first order is asserted exactly rather than loosely.
      const base =
        Date.UTC(2200, 0, 1) + Math.floor(Math.random() * 1e9) * 1_000;
      const users = [0, 1, 2].map(() =>
        User.create({
          email: uniqueEmail(),
          password: "secret1-long-enough",
        }),
      );
      for (const [index, user] of users.entries()) {
        createdIds.push(user.Id.toString());
        await repository.create(user);
        await prisma.user.update({
          where: { id: user.Id.toString() },
          data: { createdAt: new Date(base + index * 1_000) },
        });
      }
      const ids = users.map((u) => u.Id.toString());

      const page = await repository.listPaginated(new Date(base + 2_500), 2);

      expect(page.users.map((u) => u.Id.toString())).toEqual([ids[2], ids[1]]);
      expect(page.hasMore).toBe(true);

      // Limit 1: anything older than this test's window belongs to other
      // suites, whose rows may be encrypted under a different key.
      const next = await repository.listPaginated(page.users[1].CreatedAt, 1);
      expect(next.users.map((u) => u.Id.toString())).toEqual([ids[0]]);
    });

    it("neither drops nor repeats users sharing the boundary instant", async () => {
      const at = new Date(
        Date.UTC(2300, 0, 1) + Math.floor(Math.random() * 1e9) * 1_000,
      );
      const users = [0, 1, 2].map(() =>
        User.create({
          email: uniqueEmail(),
          password: "secret1-long-enough",
        }),
      );
      for (const user of users) {
        createdIds.push(user.Id.toString());
        await repository.create(user);
        await prisma.user.update({
          where: { id: user.Id.toString() },
          data: { createdAt: at },
        });
      }
      const expected = users
        .map((u) => u.Id.toString())
        .sort()
        .reverse();

      const seen: string[] = [];
      let cursor: { before: Date; id: string } = {
        before: new Date(at.getTime() + 1),
        id: "",
      };
      for (let i = 0; i < 3; i += 1) {
        const page = await repository.listPaginated(
          cursor.before,
          1,
          cursor.id || null,
        );
        const [user] = page.users;
        seen.push(user.Id.toString());
        cursor = { before: user.CreatedAt, id: user.Id.toString() };
      }

      expect(seen).toEqual(expected);
    });
  });
  describe("revokeSessions", () => {
    // logout's snapshot of the user predates anything committed during the
    // request; writing it whole would quietly lift a ban made meanwhile.
    it("moves sessionsValidFrom without touching the rest of the row", async () => {
      const user = User.create({
        email: uniqueEmail(),
        password: "secret1-long-enough",
      });
      createdIds.push(user.Id.toString());
      await repository.create(user);
      await prisma.user.update({
        where: { id: user.Id.toString() },
        data: { bannedAt: new Date() },
      });

      const at = new Date(Date.now() + 1_000);
      await repository.revokeSessions(user.Id, at);

      const found = await repository.findById(user.Id);
      expect(found?.SessionsValidFrom.getTime()).toBe(at.getTime());
      expect(found?.isBanned()).toBe(true);
    });
  });

  // Each of these writes from a copy of the row read before a slow step
  // (a bcrypt compare, a demotion's transaction). Committing something else
  // in between and then writing the stale copy must not undo it.
  describe("column-scoped writes from a stale snapshot", () => {
    async function createStale(): Promise<User> {
      const user = User.create({
        email: uniqueEmail(),
        password: "original-hash-xxxxxxxx",
      });
      createdIds.push(user.Id.toString());
      await repository.create(user);
      return user;
    }

    async function resetConcurrently(user: User): Promise<Date> {
      const resetAt = new Date(Date.now() + 5_000);
      await prisma.user.update({
        where: { id: user.Id.toString() },
        data: {
          password: "reset-hash-xxxxxxxxxxx",
          sessionsValidFrom: resetAt,
          bannedAt: new Date(),
        },
      });
      return resetAt;
    }

    it("recordSuccessfulLogin keeps a reset and a ban made meanwhile", async () => {
      const stale = await createStale();
      const resetAt = await resetConcurrently(stale);

      stale.clearFailedLogins();
      stale.recordLogin();
      await repository.recordSuccessfulLogin(stale);

      const found = await repository.findById(stale.Id);
      expect(found?.Password).toBe("reset-hash-xxxxxxxxxxx");
      expect(found?.SessionsValidFrom.getTime()).toBe(resetAt.getTime());
      expect(found?.isBanned()).toBe(true);
      expect(found?.LastLoginAt).toBeInstanceOf(Date);
    });

    it("changePasswordIfCurrent refuses once the verified hash is gone", async () => {
      const stale = await createStale();
      await resetConcurrently(stale);

      stale.changePassword("attacker-hash-xxxxxxxx");
      await expect(
        repository.changePasswordIfCurrent(stale, "original-hash-xxxxxxxx"),
      ).resolves.toBe(false);

      const found = await repository.findById(stale.Id);
      expect(found?.Password).toBe("reset-hash-xxxxxxxxxxx");
    });

    it("changePasswordIfCurrent writes when the hash still matches", async () => {
      const user = await createStale();

      user.changePassword("new-hash-xxxxxxxxxxxxx");
      await expect(
        repository.changePasswordIfCurrent(user, "original-hash-xxxxxxxx"),
      ).resolves.toBe(true);

      const found = await repository.findById(user.Id);
      expect(found?.Password).toBe("new-hash-xxxxxxxxxxxxx");
      expect(found?.SessionsValidFrom.getTime()).toBe(
        user.SessionsValidFrom.getTime(),
      );
    });

    it("changePasswordIfCurrent refuses a deleted account", async () => {
      const user = await createStale();
      await prisma.user.update({
        where: { id: user.Id.toString() },
        data: { deletedAt: new Date() },
      });

      user.changePassword("new-hash-xxxxxxxxxxxxx");
      await expect(
        repository.changePasswordIfCurrent(user, "original-hash-xxxxxxxx"),
      ).resolves.toBe(false);
    });

    it("updateProfile writes only the profile columns", async () => {
      const stale = await createStale();
      const resetAt = await resetConcurrently(stale);

      stale.changeProfile({ displayName: "Renamed" });
      await repository.updateProfile(stale);

      const found = await repository.findById(stale.Id);
      expect(found?.DisplayName).toBe("Renamed");
      expect(found?.Password).toBe("reset-hash-xxxxxxxxxxx");
      expect(found?.SessionsValidFrom.getTime()).toBe(resetAt.getTime());
      expect(found?.isBanned()).toBe(true);
    });

    it("demoteIfNotLastSysAdmin writes only the role", async () => {
      const keeper = User.create({
        email: uniqueEmail(),
        password: "secret1-long-enough",
      });
      keeper.promoteToSysAdmin();
      createdIds.push(keeper.Id.toString());
      await repository.create(keeper);

      const stale = User.create({
        email: uniqueEmail(),
        password: "original-hash-xxxxxxxx",
      });
      stale.promoteToSysAdmin();
      createdIds.push(stale.Id.toString());
      await repository.create(stale);
      await prisma.user.update({
        where: { id: stale.Id.toString() },
        data: { password: "reset-hash-xxxxxxxxxxx" },
      });

      stale.demoteToUser();
      await expect(repository.demoteIfNotLastSysAdmin(stale)).resolves.toBe(
        true,
      );

      const found = await repository.findById(stale.Id);
      expect(found?.isSysAdmin()).toBe(false);
      expect(found?.Password).toBe("reset-hash-xxxxxxxxxxx");
    });
  });

  describe("registerFailedLogin", () => {
    async function createUser(): Promise<User> {
      const user = User.create({
        email: uniqueEmail(),
        password: "secret1-long-enough",
      });
      createdIds.push(user.Id.toString());
      await repository.create(user);
      return user;
    }

    it("counts every concurrent failure instead of losing attempts", async () => {
      const user = await createUser();

      await Promise.all(
        Array.from({ length: 5 }, () =>
          repository.registerFailedLogin(user.Id, 100, 60_000),
        ),
      );

      const found = await repository.findById(user.Id);
      expect(found?.FailedLoginAttempts).toBe(5);
    });

    it("locks the account once the threshold is reached", async () => {
      const user = await createUser();

      for (let i = 0; i < 3; i += 1) {
        await repository.registerFailedLogin(user.Id, 3, 60_000);
      }

      const found = await repository.findById(user.Id);
      expect(found?.isLockedOut()).toBe(true);
    });

    // The failed-login write is fire-and-forget with a copy of the user read
    // before it; it must not write that stale copy back over a ban (or any
    // other column) committed in the meantime.
    it("does not overwrite unrelated columns changed concurrently", async () => {
      const user = await createUser();

      const banned = (await repository.findById(user.Id))!;
      banned.ban();
      await repository.update(banned);

      await repository.registerFailedLogin(user.Id, 10, 60_000);

      const found = await repository.findById(user.Id);
      expect(found?.isBanned()).toBe(true);
      expect(found?.FailedLoginAttempts).toBe(1);
    });

    it("is a no-op for an unknown user", async () => {
      await expect(
        repository.registerFailedLogin(UserId.create(), 10, 60_000),
      ).resolves.toBeUndefined();
    });
  });
});

describe("PrismaUserRepository re-auth lockout", () => {
  const repository = new PrismaUserRepository();
  const ids: string[] = [];

  afterEach(async () => {
    await prisma.user.deleteMany({ where: { id: { in: ids } } });
    ids.length = 0;
  });

  async function createUser(): Promise<User> {
    const user = User.create({
      email: uniqueEmail(),
      password: "secret1-long-enough",
    });
    ids.push(user.Id.toString());
    await repository.create(user);
    return user;
  }

  // The bound the claim exists for: however many attempts arrive at once,
  // only maxAttempts are granted (and so ever compared).
  it("grants at most maxAttempts of many concurrent claims", async () => {
    const user = await createUser();

    const claims = await Promise.all(
      Array.from({ length: 12 }, () =>
        repository.claimReauthAttempt(user.Id, 5, 60_000),
      ),
    );

    expect(claims.filter((claim) => claim.granted)).toHaveLength(5);
    const refused = claims.filter((claim) => !claim.granted);
    expect(refused).toHaveLength(7);
    for (const claim of refused) {
      expect(claim.lockedUntil?.getTime()).toBeGreaterThan(Date.now());
    }
    const found = await repository.findById(user.Id);
    expect(found?.FailedReauthAttempts).toBe(5);
    expect(found?.isReauthLockedOut()).toBe(true);
  });

  it("is independent of login's lockout, and clearing touches only re-auth", async () => {
    const user = await createUser();
    for (let i = 0; i < 3; i += 1) {
      await repository.registerFailedLogin(user.Id, 3, 60_000);
    }

    const claim = await repository.claimReauthAttempt(user.Id, 3, 60_000);
    expect(claim).toEqual({ granted: true, lockedUntil: null });

    await repository.clearReauthAttempts(user.Id);
    const found = await repository.findById(user.Id);
    expect(found?.FailedReauthAttempts).toBe(0);
    expect(found?.isLockedOut()).toBe(true);
    expect(found?.FailedLoginAttempts).toBe(3);
  });

  it("does not overwrite unrelated columns changed concurrently", async () => {
    const user = await createUser();
    const banned = (await repository.findById(user.Id))!;
    banned.ban();
    await repository.update(banned);

    await repository.claimReauthAttempt(user.Id, 5, 60_000);

    const found = await repository.findById(user.Id);
    expect(found?.isBanned()).toBe(true);
    expect(found?.FailedReauthAttempts).toBe(1);
  });

  it("refuses an unknown user", async () => {
    await expect(
      repository.claimReauthAttempt(UserId.create(), 5, 60_000),
    ).resolves.toEqual({ granted: false, lockedUntil: null });
  });
});

describe("PrismaUserRepository.softDeleteIfNotLastSysAdmin and sheet change requests", () => {
  it("refuses to soft-delete an account that owns a campaign", async () => {
    const user = User.create({
      email: uniqueEmail(),
      password: "secret1-long-enough",
    });
    createdIds.push(user.Id.toString());
    await repository.create(user);
    const campaign = await prisma.campaign.create({
      data: { id: randomUUID(), name: `test-campaign-${randomUUID()}` },
    });
    try {
      await prisma.campaignMember.create({
        data: {
          campaignId: campaign.id,
          userId: user.Id.toString(),
          role: "OWNER",
        },
      });

      // The services check ownership before this write; a transfer to this
      // user landing in between is what the in-transaction check catches.
      user.markDeleted();
      await expect(
        repository.softDeleteIfNotLastSysAdmin(user),
      ).rejects.toThrow("owns a campaign");
      const after = await prisma.user.findUniqueOrThrow({
        where: { id: user.Id.toString() },
      });
      expect(after.deletedAt).toBeNull();
    } finally {
      await prisma.campaign.delete({ where: { id: campaign.id } });
    }
  });

  it("closes the deleted account's pending sheet change requests", async () => {
    const user = User.create({
      email: uniqueEmail(),
      password: "secret1-long-enough",
    });
    createdIds.push(user.Id.toString());
    await repository.create(user);
    const campaign = await prisma.campaign.create({
      data: { id: randomUUID(), name: `test-campaign-${randomUUID()}` },
    });
    try {
      const pc = await prisma.entity.create({
        data: {
          id: randomUUID(),
          campaignId: campaign.id,
          type: "Wayfarer",
          category: "CHARACTER",
          hiddenFromGraph: false,
          isPlayerCharacter: true,
          ownerUserId: user.Id.toString(),
          name: `pc-${randomUUID()}`,
        },
      });
      const request = await prisma.sheetChangeRequest.create({
        data: {
          id: randomUUID(),
          campaignId: campaign.id,
          entityId: pc.id,
          requesterUserId: user.Id.toString(),
          proposedExtensionValues: { str: 60 },
        },
      });

      // The requester FK only cascades on a hard delete; a soft-deleted
      // account's proposal used to stay PENDING and keep the sheet locked.
      user.markDeleted();
      await expect(repository.softDeleteIfNotLastSysAdmin(user)).resolves.toBe(
        true,
      );

      const after = await prisma.sheetChangeRequest.findUniqueOrThrow({
        where: { id: request.id },
      });
      expect(after.status).toBe("REJECTED");
      expect(after.reviewerUserId).toBeNull();
    } finally {
      await prisma.campaign.delete({ where: { id: campaign.id } });
    }
  });
});

describe("PrismaUserRepository.softDeleteAccount", () => {
  async function ownedCampaign(
    user: User,
    options: { archived: boolean; otherMember?: User },
  ) {
    const campaign = await prisma.campaign.create({
      data: {
        id: randomUUID(),
        name: `test-campaign-${randomUUID()}`,
        archivedAt: options.archived ? new Date() : null,
      },
    });
    await prisma.campaignMember.create({
      data: {
        campaignId: campaign.id,
        userId: user.Id.toString(),
        role: "OWNER",
      },
    });
    if (options.otherMember) {
      await prisma.campaignMember.create({
        data: {
          campaignId: campaign.id,
          userId: options.otherMember.Id.toString(),
          role: "PLAYER",
        },
      });
    }
    return campaign;
  }

  async function newUser(): Promise<User> {
    const user = User.create({
      email: uniqueEmail(),
      password: "secret1-long-enough",
    });
    createdIds.push(user.Id.toString());
    await repository.create(user);
    return user;
  }

  it("lists only archived campaigns the user owns alone", async () => {
    const user = await newUser();
    const other = await newUser();
    const alone = await ownedCampaign(user, { archived: true });
    const shared = await ownedCampaign(user, {
      archived: true,
      otherMember: other,
    });
    const live = await ownedCampaign(user, { archived: false });
    try {
      await expect(
        repository.listAbandonedArchivedCampaignIds(user.Id.toString()),
      ).resolves.toEqual([alone.id]);
    } finally {
      await prisma.campaign.deleteMany({
        where: { id: { in: [alone.id, shared.id, live.id] } },
      });
    }
  });

  it("deletes the abandoned archived campaign with the account and reports its files", async () => {
    const user = await newUser();
    const campaign = await ownedCampaign(user, { archived: true });
    const entity = await prisma.entity.create({
      data: {
        id: randomUUID(),
        campaignId: campaign.id,
        type: "NPC",
        category: "CHARACTER",
        hiddenFromGraph: false,
        name: `npc-${randomUUID()}`,
        image: "/uploads/placeholder/portrait.png",
      },
    });
    const image = `/uploads/${entity.id}/portrait.png`;
    await prisma.entity.update({ where: { id: entity.id }, data: { image } });

    user.markDeleted();
    const result = await repository.softDeleteAccount(user, [campaign.id]);

    expect(result.deleted).toBe(true);
    expect(result.orphanedUploads).toEqual([
      { url: image, ownerIds: [entity.id, campaign.id] },
    ]);
    await expect(
      prisma.campaign.findUnique({ where: { id: campaign.id } }),
    ).resolves.toBeNull();
    const after = await prisma.user.findUniqueOrThrow({
      where: { id: user.Id.toString() },
    });
    expect(after.deletedAt).not.toBeNull();
  });

  // Someone joined (or it was restored) after the service's read: the
  // campaign now has somebody to lose it, so nothing is deleted.
  it("deletes nothing when a listed campaign is no longer abandoned", async () => {
    const user = await newUser();
    const other = await newUser();
    const campaign = await ownedCampaign(user, {
      archived: true,
      otherMember: other,
    });
    try {
      user.markDeleted();
      await expect(
        repository.softDeleteAccount(user, [campaign.id]),
      ).rejects.toThrow("changed while your account was being deleted");
      await expect(
        prisma.campaign.findUnique({ where: { id: campaign.id } }),
      ).resolves.not.toBeNull();
      const after = await prisma.user.findUniqueOrThrow({
        where: { id: user.Id.toString() },
      });
      expect(after.deletedAt).toBeNull();
    } finally {
      await prisma.campaign.delete({ where: { id: campaign.id } });
    }
  });

  // The audit row commits in the deletion's transaction: never a deleted
  // account without its record, never a record for a refused deletion.
  it("writes the audit entry in the same transaction as the deletion", async () => {
    const user = await newUser();
    const audit = AdminAuditEntry.create({
      actorUserId: user.Id,
      action: "DELETE_ACCOUNT",
      targetUserId: user.Id,
      ip: "203.0.113.20",
    });
    try {
      user.markDeleted();
      const result = await repository.softDeleteAccount(user, [], audit);

      expect(result.deleted).toBe(true);
      const row = await prisma.adminAuditLog.findUniqueOrThrow({
        where: { id: audit.Id.toString() },
      });
      expect(row.action).toBe("DELETE_ACCOUNT");
      expect(row.ip).toBe("203.0.113.20");
    } finally {
      await prisma.adminAuditLog.deleteMany({
        where: { id: audit.Id.toString() },
      });
    }
  });

  it("writes no audit entry when the deletion is refused", async () => {
    const user = await newUser();
    const live = await ownedCampaign(user, { archived: false });
    const audit = AdminAuditEntry.create({
      actorUserId: user.Id,
      action: "DELETE_ACCOUNT",
      targetUserId: user.Id,
    });
    try {
      user.markDeleted();
      await expect(
        repository.softDeleteAccount(user, [], audit),
      ).rejects.toThrow("owns a campaign");
      await expect(
        prisma.adminAuditLog.findUnique({ where: { id: audit.Id.toString() } }),
      ).resolves.toBeNull();
    } finally {
      await prisma.campaign.delete({ where: { id: live.id } });
    }
  });

  it("keeps the archived campaign when another owned campaign refuses the delete", async () => {
    const user = await newUser();
    const archived = await ownedCampaign(user, { archived: true });
    const live = await ownedCampaign(user, { archived: false });
    try {
      user.markDeleted();
      await expect(
        repository.softDeleteAccount(user, [archived.id]),
      ).rejects.toThrow("owns a campaign");
      await expect(
        prisma.campaign.findUnique({ where: { id: archived.id } }),
      ).resolves.not.toBeNull();
    } finally {
      await prisma.campaign.deleteMany({
        where: { id: { in: [archived.id, live.id] } },
      });
    }
  });
});

describe("PrismaUserRepository.findByIds", () => {
  it("returns the users it finds, decrypted like findById, and skips the rest", async () => {
    const users = [0, 1].map(() =>
      User.create({ email: uniqueEmail(), password: "secret1-long-enough" }),
    );
    for (const user of users) {
      createdIds.push(user.Id.toString());
      await repository.create(user);
    }

    const found = await repository.findByIds([
      users[0].Id,
      UserId.create(),
      users[1].Id,
    ]);

    expect(
      found.map((user) => [user.Id.toString(), user.Email]).sort(),
    ).toEqual(users.map((user) => [user.Id.toString(), user.Email]).sort());
  });
});

describe("PrismaUserRepository.changePasswordIfCurrent and reset links", () => {
  it.each([
    ["retires them with the change", "original-hash-xxxxxxxx", true],
    ["keeps them when the change is refused", "another-hash-xxxxxxxxx", false],
  ])("%s", async (_name, expected, changes) => {
    const user = User.create({
      email: uniqueEmail(),
      password: "original-hash-xxxxxxxx",
    });
    createdIds.push(user.Id.toString());
    await repository.create(user);
    const link = await prisma.passwordResetToken.create({
      data: {
        id: randomUUID(),
        userId: user.Id.toString(),
        tokenHash: randomUUID(),
        expiresAt: new Date(Date.now() + 60_000),
      },
    });

    user.changePassword("new-hash-xxxxxxxxxxxxx");
    await expect(
      repository.changePasswordIfCurrent(user, expected),
    ).resolves.toBe(changes);

    const after = await prisma.passwordResetToken.findUniqueOrThrow({
      where: { id: link.id },
    });
    expect(after.usedAt !== null).toBe(changes);
  });
});
