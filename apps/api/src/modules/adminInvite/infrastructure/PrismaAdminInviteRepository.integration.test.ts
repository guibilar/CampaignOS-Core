import { afterEach, describe, expect, it } from "vitest";
import { randomUUID } from "node:crypto";
import {
  AdminAuditEntry,
  AdminInvite,
  User,
  UserId,
  ValidationError,
} from "@campaignos/domain";
import {
  encryptEmail,
  hashEmailForLookup,
  prisma,
  UserMapper,
} from "@campaignos/database";
import { PrismaAdminInviteRepository } from "./PrismaAdminInviteRepository";

const repository = new PrismaAdminInviteRepository();
const createdInviteIds: string[] = [];
const createdUserIds: string[] = [];

async function createUser(
  email?: string,
  role: "USER" | "SYSADMIN" = "USER",
): Promise<string> {
  const rawEmail = email ?? `test-user-${randomUUID()}@example.com`;
  const user = await prisma.user.create({
    data: {
      id: randomUUID(),
      email: encryptEmail(rawEmail),
      emailHash: hashEmailForLookup(rawEmail),
      password: "hashed-password-placeholder",
      campaignOsNumber: User.generateCampaignOsNumber(),
      displayName: "test-user",
      role,
    },
  });
  createdUserIds.push(user.id);
  return user.id;
}

function makeInvite(overrides: {
  email: string;
  invitedByUserId: string;
  expiresAt?: Date;
}): AdminInvite {
  const invite = AdminInvite.create({
    email: overrides.email,
    tokenHash: `hash-${randomUUID()}`,
    invitedByUserId: UserId.fromString(overrides.invitedByUserId),
    expiresAt:
      overrides.expiresAt ?? new Date(Date.now() + 7 * 24 * 60 * 60 * 1000),
  });
  createdInviteIds.push(invite.Id.toString());
  return invite;
}

afterEach(async () => {
  if (createdInviteIds.length > 0) {
    await prisma.adminInvite.deleteMany({
      where: { id: { in: createdInviteIds } },
    });
    createdInviteIds.length = 0;
  }
  if (createdUserIds.length > 0) {
    await prisma.user.deleteMany({ where: { id: { in: createdUserIds } } });
    createdUserIds.length = 0;
  }
});

describe("PrismaAdminInviteRepository", () => {
  it("creates an invite and finds it by token hash", async () => {
    const inviterId = await createUser();
    const invite = makeInvite({
      email: "invitee@example.com",
      invitedByUserId: inviterId,
    });

    await repository.create(invite);
    const found = await repository.findByTokenHash(invite.TokenHash);

    expect(found).not.toBeNull();
    expect(found?.Id.equals(invite.Id)).toBe(true);
    expect(found?.Email).toBe("invitee@example.com");
    expect(found?.Status).toBe("PENDING");
  });

  it("finds a pending invite by email", async () => {
    const inviterId = await createUser();
    const invite = makeInvite({
      email: "invitee@example.com",
      invitedByUserId: inviterId,
    });
    await repository.create(invite);

    const found = await repository.findPendingByEmail("invitee@example.com");

    expect(found?.Id.equals(invite.Id)).toBe(true);
  });

  it("does not find a revoked invite via findPendingByEmail", async () => {
    const inviterId = await createUser();
    const invite = makeInvite({
      email: "invitee@example.com",
      invitedByUserId: inviterId,
    });
    await repository.create(invite);
    invite.revoke();
    await repository.update(invite);

    const found = await repository.findPendingByEmail("invitee@example.com");

    expect(found).toBeNull();
  });

  it("lists all invites", async () => {
    const inviterId = await createUser();
    await repository.create(
      makeInvite({ email: "a@example.com", invitedByUserId: inviterId }),
    );
    await repository.create(
      makeInvite({ email: "b@example.com", invitedByUserId: inviterId }),
    );

    const invites = await repository.listAll();

    expect(
      invites
        .map((i) => i.Email)
        .filter(
          (email) => email === "a@example.com" || email === "b@example.com",
        )
        .sort(),
    ).toEqual(["a@example.com", "b@example.com"]);
  });

  it("rejects a second concurrent PENDING invite for the same email at the DB level", async () => {
    const inviterId = await createUser();
    await repository.create(
      makeInvite({ email: "invitee@example.com", invitedByUserId: inviterId }),
    );

    await expect(
      repository.create(
        makeInvite({
          email: "invitee@example.com",
          invitedByUserId: inviterId,
        }),
      ),
    ).rejects.toThrow(ValidationError);
  });

  // The manager's revoke was computed from a read taken before the invitee
  // accepted; it must not flip the row back over the account it created.
  it("refuses to write a revoke over an invite accepted since it was read", async () => {
    const inviterId = await createUser(undefined, "SYSADMIN");
    const inviteeEmail = `invitee-${randomUUID()}@example.com`;
    const invite = makeInvite({
      email: inviteeEmail,
      invitedByUserId: inviterId,
    });
    await repository.create(invite);
    const staleRead = (await repository.findByTokenHash(invite.TokenHash))!;
    const user = User.create({
      email: inviteeEmail,
      password: "hashed-password-placeholder",
    });
    createdUserIds.push(user.Id.toString());
    await repository.acceptAndCreateUser(invite.Id, invite.TokenHash, user);

    staleRead.revoke();
    await expect(repository.update(staleRead)).rejects.toThrow(ValidationError);
    expect((await repository.findByTokenHash(invite.TokenHash))?.Status).toBe(
      "ACCEPTED",
    );
  });

  it("allows a new PENDING invite once the prior one is revoked", async () => {
    const inviterId = await createUser();
    const first = makeInvite({
      email: "invitee@example.com",
      invitedByUserId: inviterId,
    });
    await repository.create(first);
    first.revoke();
    await repository.update(first);

    const second = makeInvite({
      email: "invitee@example.com",
      invitedByUserId: inviterId,
    });
    await expect(repository.create(second)).resolves.toBeUndefined();
  });

  describe("acceptAndCreateUser", () => {
    // Only an active SysAdmin's invite can create an account.
    const createInviter = () => createUser(undefined, "SYSADMIN");

    it("marks the invite ACCEPTED and creates the User", async () => {
      const inviterId = await createInviter();
      const inviteeEmail = `invitee-${randomUUID()}@example.com`;
      const invite = makeInvite({
        email: inviteeEmail,
        invitedByUserId: inviterId,
      });
      await repository.create(invite);
      const user = User.create({
        email: inviteeEmail,
        password: "hashed-password-placeholder",
      });
      createdUserIds.push(user.Id.toString());

      await repository.acceptAndCreateUser(invite.Id, invite.TokenHash, user);

      const persistedUser = await prisma.user.findUnique({
        where: { id: user.Id.toString() },
      });
      expect(persistedUser && UserMapper.toDomain(persistedUser).Email).toBe(
        inviteeEmail,
      );

      const persistedInvite = await repository.findByTokenHash(
        invite.TokenHash,
      );
      expect(persistedInvite?.Status).toBe("ACCEPTED");
      expect(persistedInvite?.AcceptedAt).not.toBeNull();
    });

    it("only lets one of two concurrent accepts succeed", async () => {
      const inviterId = await createInviter();
      const inviteeEmail = `invitee-${randomUUID()}@example.com`;
      const invite = makeInvite({
        email: inviteeEmail,
        invitedByUserId: inviterId,
      });
      await repository.create(invite);
      const userA = User.create({
        email: inviteeEmail,
        password: "hashed-password-placeholder",
      });
      const userB = User.create({
        email: inviteeEmail,
        password: "hashed-password-placeholder",
      });
      createdUserIds.push(userA.Id.toString(), userB.Id.toString());

      const results = await Promise.allSettled([
        repository.acceptAndCreateUser(invite.Id, invite.TokenHash, userA),
        repository.acceptAndCreateUser(invite.Id, invite.TokenHash, userB),
      ]);

      const fulfilled = results.filter((r) => r.status === "fulfilled");
      const rejected = results.filter((r) => r.status === "rejected");
      expect(fulfilled).toHaveLength(1);
      expect(rejected).toHaveLength(1);
    });

    it("refuses a link superseded by a reissue, and an expired invite", async () => {
      const inviterId = await createInviter();
      const inviteeEmail = `invitee-${randomUUID()}@example.com`;
      const invite = makeInvite({
        email: inviteeEmail,
        invitedByUserId: inviterId,
      });
      await repository.create(invite);
      const supersededHash = invite.TokenHash;
      invite.reissue(
        `hash-${randomUUID()}`,
        new Date(Date.now() + 60_000),
        UserId.fromString(inviterId),
      );
      await repository.update(invite);
      const user = User.create({
        email: inviteeEmail,
        password: "hashed-password-placeholder",
      });
      createdUserIds.push(user.Id.toString());

      await expect(
        repository.acceptAndCreateUser(invite.Id, supersededHash, user),
      ).rejects.toThrow("This invite is no longer valid.");

      await prisma.adminInvite.update({
        where: { id: invite.Id.toString() },
        data: { expiresAt: new Date(Date.now() - 1000) },
      });
      await expect(
        repository.acceptAndCreateUser(invite.Id, invite.TokenHash, user),
      ).rejects.toThrow("This invite is no longer valid.");
      expect(
        await prisma.user.findUnique({ where: { id: user.Id.toString() } }),
      ).toBeNull();
    });

    it("surfaces a duplicate email as a ValidationError instead of a raw Prisma error", async () => {
      const inviterId = await createInviter();
      const existingEmail = `existing-${randomUUID()}@example.com`;
      await createUser(existingEmail);
      const invite = makeInvite({
        email: existingEmail,
        invitedByUserId: inviterId,
      });
      await repository.create(invite);
      const user = User.create({
        email: existingEmail,
        password: "hashed-password-placeholder",
      });

      await expect(
        repository.acceptAndCreateUser(invite.Id, invite.TokenHash, user),
      ).rejects.toThrow("An account with this email already exists.");
    });

    it("refuses an invite whose inviter is no longer an active SysAdmin", async () => {
      for (const change of [
        { bannedAt: new Date() },
        { role: "USER" as const },
        { deletedAt: new Date() },
      ]) {
        const inviterId = await createInviter();
        const inviteeEmail = `invitee-${randomUUID()}@example.com`;
        const invite = makeInvite({
          email: inviteeEmail,
          invitedByUserId: inviterId,
        });
        await repository.create(invite);
        await prisma.user.update({ where: { id: inviterId }, data: change });
        const user = User.create({
          email: inviteeEmail,
          password: "hashed-password-placeholder",
        });
        createdUserIds.push(user.Id.toString());

        await expect(
          repository.acceptAndCreateUser(invite.Id, invite.TokenHash, user),
        ).rejects.toThrow("This invite is no longer valid.");
        expect(
          await prisma.user.findUnique({ where: { id: user.Id.toString() } }),
        ).toBeNull();
        expect(
          (await repository.findByTokenHash(invite.TokenHash))?.Status,
        ).toBe("PENDING");
      }
    });

    it("honours a resend by an active SysAdmin after the original inviter was demoted", async () => {
      const originalInviterId = await createInviter();
      const resenderId = await createInviter();
      const inviteeEmail = `invitee-${randomUUID()}@example.com`;
      const invite = makeInvite({
        email: inviteeEmail,
        invitedByUserId: originalInviterId,
      });
      await repository.create(invite);
      await prisma.user.update({
        where: { id: originalInviterId },
        data: { role: "USER" },
      });

      invite.reissue(
        `hash-${randomUUID()}`,
        new Date(Date.now() + 60_000),
        UserId.fromString(resenderId),
      );
      await repository.update(invite);

      // The resender is persisted as the inviter of record...
      expect(
        (
          await repository.findByTokenHash(invite.TokenHash)
        )?.InvitedByUserId.toString(),
      ).toBe(resenderId);

      // ...so the resent link is acceptable.
      const user = User.create({
        email: inviteeEmail,
        password: "hashed-password-placeholder",
      });
      createdUserIds.push(user.Id.toString());
      await repository.acceptAndCreateUser(invite.Id, invite.TokenHash, user);

      expect((await repository.findByTokenHash(invite.TokenHash))?.Status).toBe(
        "ACCEPTED",
      );
    });
  });
});

// The audit row shares the invite write's transaction: a create or revoke is
// never committed without its record, and a refused write records nothing.
describe("PrismaAdminInviteRepository audit entries", () => {
  function auditFor(
    invite: AdminInvite,
    actorId: string,
    action: "CREATE_ADMIN_INVITE" | "REVOKE_ADMIN_INVITE",
  ) {
    return AdminAuditEntry.create({
      actorUserId: UserId.fromString(actorId),
      action,
      targetType: "AdminInvite",
      targetId: invite.Id.toString(),
      ip: "198.51.100.30",
    });
  }

  async function auditRows(invite: AdminInvite) {
    return prisma.adminAuditLog.findMany({
      where: { targetId: invite.Id.toString() },
      orderBy: { createdAt: "asc" },
    });
  }

  afterEach(async () => {
    await prisma.adminAuditLog.deleteMany({
      where: { targetType: "AdminInvite", ip: "198.51.100.30" },
    });
  });

  it("writes the entry with a create and with a revoke", async () => {
    const inviterId = await createUser();
    const invite = makeInvite({
      email: `invitee-${randomUUID()}@example.com`,
      invitedByUserId: inviterId,
    });

    await repository.create(
      invite,
      auditFor(invite, inviterId, "CREATE_ADMIN_INVITE"),
    );
    invite.revoke();
    await repository.update(
      invite,
      auditFor(invite, inviterId, "REVOKE_ADMIN_INVITE"),
    );

    const rows = await auditRows(invite);
    expect(rows.map((row) => row.action)).toEqual([
      "CREATE_ADMIN_INVITE",
      "REVOKE_ADMIN_INVITE",
    ]);
    expect(rows[0]!.ip).toBe("198.51.100.30");
  });

  it("records nothing when the update is refused", async () => {
    const inviterId = await createUser();
    const invite = makeInvite({
      email: `invitee-${randomUUID()}@example.com`,
      invitedByUserId: inviterId,
    });
    await repository.create(invite);
    await prisma.adminInvite.update({
      where: { id: invite.Id.toString() },
      data: { status: "ACCEPTED" },
    });

    invite.revoke();
    await expect(
      repository.update(
        invite,
        auditFor(invite, inviterId, "REVOKE_ADMIN_INVITE"),
      ),
    ).rejects.toBeInstanceOf(ValidationError);
    await expect(auditRows(invite)).resolves.toEqual([]);
  });
});
