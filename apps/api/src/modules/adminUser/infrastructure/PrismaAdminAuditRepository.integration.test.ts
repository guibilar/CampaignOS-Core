import { randomUUID } from "node:crypto";
import { afterEach, describe, expect, it } from "vitest";
import { AdminAuditEntry, User } from "@campaignos/domain";
import { prisma, PrismaUserRepository } from "@campaignos/database";

import { PrismaAdminAuditRepository } from "./PrismaAdminAuditRepository";

const users = new PrismaUserRepository();
const repository = new PrismaAdminAuditRepository();
const createdUserIds: string[] = [];

afterEach(async () => {
  if (createdUserIds.length > 0) {
    await prisma.apiToken.deleteMany({
      where: { userId: { in: createdUserIds } },
    });
    await prisma.adminAuditLog.deleteMany({
      where: { targetUserId: { in: createdUserIds } },
    });
    await prisma.user.deleteMany({ where: { id: { in: createdUserIds } } });
    createdUserIds.length = 0;
  }
});

async function createUser(): Promise<User> {
  const user = User.create({
    email: `audit-${randomUUID()}@example.com`,
    password: "secret1-long-enough",
  });
  createdUserIds.push(user.Id.toString());
  await users.create(user);
  return user;
}

function entryFor(user: User) {
  return AdminAuditEntry.create({
    actorUserId: null,
    action: "BAN_USER",
    targetUserId: user.Id,
  });
}

describe("PrismaAdminAuditRepository.recordWithUserUpdate", () => {
  it("writes the admin columns and the audit row together", async () => {
    const user = await createUser();
    user.ban();

    await expect(
      repository.recordWithUserUpdate(user, entryFor(user)),
    ).resolves.toBe(true);

    expect((await users.findById(user.Id))?.isBanned()).toBe(true);
    expect(
      await prisma.adminAuditLog.count({
        where: { targetUserId: user.Id.toString() },
      }),
    ).toBe(1);
  });

  // An unban must not revive what the account held before the ban.
  it("revokes sessions and API tokens on ban", async () => {
    const user = await createUser();
    const before = await prisma.user.findUniqueOrThrow({
      where: { id: user.Id.toString() },
    });
    await prisma.apiToken.create({
      data: {
        userId: user.Id.toString(),
        name: "t",
        tokenHash: `hash-${randomUUID()}`,
        campaignIds: [],
      },
    });
    user.ban();

    await repository.recordWithUserUpdate(user, entryFor(user));

    const after = await prisma.user.findUniqueOrThrow({
      where: { id: user.Id.toString() },
    });
    expect(after.sessionsValidFrom.getTime()).toBeGreaterThan(
      before.sessionsValidFrom.getTime(),
    );
    expect(
      await prisma.apiToken.count({
        where: { userId: user.Id.toString(), revokedAt: null },
      }),
    ).toBe(0);
  });

  it("retires mailed reset and email-change links on ban", async () => {
    const user = await createUser();
    const userId = user.Id.toString();
    const expiresAt = new Date(Date.now() + 60_000);
    await prisma.passwordResetToken.create({
      data: {
        id: randomUUID(),
        userId,
        tokenHash: randomUUID(),
        expiresAt,
      },
    });
    const newEmail = `banned-${randomUUID()}@example.com`;
    await prisma.emailChangeRequest.create({
      data: {
        id: randomUUID(),
        userId,
        newEmail,
        tokenHash: randomUUID(),
        expiresAt,
      },
    });
    user.ban();

    await repository.recordWithUserUpdate(user, entryFor(user));

    const where = { userId, usedAt: null };
    expect(await prisma.passwordResetToken.count({ where })).toBe(0);
    expect(await prisma.emailChangeRequest.count({ where })).toBe(0);
  });

  // A ban built from a read taken before the account was deleted used to
  // write the whole stale row back: old email, deletedAt null.
  it("does not resurrect an account deleted after the read", async () => {
    const user = await createUser();
    const stale = (await users.findById(user.Id))!;
    user.markDeleted();
    await users.update(user);

    stale.ban();
    await expect(
      repository.recordWithUserUpdate(stale, entryFor(stale)),
    ).rejects.toThrow("No user found");

    const after = await prisma.user.findUniqueOrThrow({
      where: { id: user.Id.toString() },
    });
    expect(after.deletedAt).not.toBeNull();
    expect(after.bannedAt).toBeNull();
  });

  it("leaves columns outside the admin action alone", async () => {
    const user = await createUser();
    const stale = (await users.findById(user.Id))!;
    await prisma.user.update({
      where: { id: user.Id.toString() },
      data: { password: "changed-since-the-read" },
    });

    stale.ban();
    await repository.recordWithUserUpdate(stale, entryFor(stale));

    const after = await prisma.user.findUniqueOrThrow({
      where: { id: user.Id.toString() },
    });
    expect(after.password).toBe("changed-since-the-read");
  });

  it("lets a guarded ban through while another active SysAdmin remains", async () => {
    const other = await createUser();
    other.promoteToSysAdmin();
    await users.update(other);
    const target = await createUser();
    target.promoteToSysAdmin();
    await users.update(target);

    target.ban();
    await expect(
      repository.recordWithUserUpdate(target, entryFor(target), {
        guardLastActiveSysAdmin: true,
      }),
    ).resolves.toBe(true);
  });

  // A demote built from a read taken before a concurrent ban used to write
  // both admin columns back, carrying bannedAt: null over the ban.
  it("writes only the column its action owns, so a demote can't undo a ban", async () => {
    const other = await createUser();
    other.promoteToSysAdmin();
    await users.update(other);
    const target = await createUser();
    target.promoteToSysAdmin();
    await users.update(target);
    const stale = (await users.findById(target.Id))!;
    await prisma.user.update({
      where: { id: target.Id.toString() },
      data: { bannedAt: new Date() },
    });

    stale.demoteToUser();
    await repository.recordWithUserUpdate(
      stale,
      AdminAuditEntry.create({
        actorUserId: null,
        action: "DEMOTE_FROM_SYSADMIN",
        targetUserId: stale.Id,
      }),
    );

    const after = await prisma.user.findUniqueOrThrow({
      where: { id: target.Id.toString() },
    });
    expect(after.role).toBe("USER");
    expect(after.bannedAt).not.toBeNull();
  });
});
