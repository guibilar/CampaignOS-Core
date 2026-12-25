import { afterEach, describe, expect, it } from "vitest";
import { randomUUID } from "node:crypto";
import {
  PasswordResetToken,
  PasswordResetTokenId,
  User,
  UserId,
} from "@campaignos/domain";
import { encryptEmail, hashEmailForLookup, prisma } from "@campaignos/database";
import { PrismaPasswordResetTokenRepository } from "./PrismaPasswordResetTokenRepository";

const repository = new PrismaPasswordResetTokenRepository();
const createdTokenIds: string[] = [];
const createdUserIds: string[] = [];

async function createUser(): Promise<string> {
  const rawEmail = `test-user-${randomUUID()}@example.com`;
  const user = await prisma.user.create({
    data: {
      id: randomUUID(),
      email: encryptEmail(rawEmail),
      emailHash: hashEmailForLookup(rawEmail),
      password: "hashed-password-placeholder",
      campaignOsNumber: User.generateCampaignOsNumber(),
      displayName: "test-user",
    },
  });
  createdUserIds.push(user.id);
  return user.id;
}

function makeToken(overrides: {
  userId: string;
  expiresAt?: Date;
}): PasswordResetToken {
  const token = PasswordResetToken.create({
    userId: UserId.fromString(overrides.userId),
    tokenHash: `hash-${randomUUID()}`,
    expiresAt: overrides.expiresAt ?? new Date(Date.now() + 60 * 60 * 1000),
  });
  createdTokenIds.push(token.Id.toString());
  return token;
}

afterEach(async () => {
  if (createdTokenIds.length > 0) {
    await prisma.passwordResetToken.deleteMany({
      where: { id: { in: createdTokenIds } },
    });
    createdTokenIds.length = 0;
  }
  if (createdUserIds.length > 0) {
    await prisma.user.deleteMany({ where: { id: { in: createdUserIds } } });
    createdUserIds.length = 0;
  }
});

describe("PrismaPasswordResetTokenRepository", () => {
  it("creates a token and finds it by token hash", async () => {
    const userId = await createUser();
    const token = makeToken({ userId });

    await repository.create(token);
    const found = await repository.findByTokenHash(token.TokenHash);

    expect(found).not.toBeNull();
    expect(found?.Id.equals(token.Id)).toBe(true);
    expect(found?.UsedAt).toBeNull();
  });

  it("finds the active token for a user", async () => {
    const userId = await createUser();
    const token = makeToken({ userId });
    await repository.create(token);

    const found = await repository.findActiveByUserId(
      UserId.fromString(userId),
    );

    expect(found?.Id.equals(token.Id)).toBe(true);
  });

  it("does not find a used token via findActiveByUserId", async () => {
    const userId = await createUser();
    const token = makeToken({ userId });
    await repository.create(token);
    token.use();
    await repository.update(token);

    const found = await repository.findActiveByUserId(
      UserId.fromString(userId),
    );

    expect(found).toBeNull();
  });

  it("rejects a second concurrent active token for the same user at the DB level", async () => {
    const userId = await createUser();
    await repository.create(makeToken({ userId }));

    await expect(repository.create(makeToken({ userId }))).rejects.toThrow();
  });

  it("allows a new active token once the prior one is used", async () => {
    const userId = await createUser();
    const first = makeToken({ userId });
    await repository.create(first);
    first.use();
    await repository.update(first);

    const second = makeToken({ userId });
    await expect(repository.create(second)).resolves.toBeUndefined();
  });

  it("refuses to revive a token retired after it was read", async () => {
    const userId = await createUser();
    const token = makeToken({ userId });
    await repository.create(token);
    const stale = (await repository.findActiveByUserId(token.UserId))!;

    await repository.invalidateActiveForUser(token.UserId);
    stale.reissue(randomUUID(), new Date(Date.now() + 60_000));

    await expect(repository.update(stale)).rejects.toThrow("no longer valid");
    expect(await repository.findActiveByUserId(token.UserId)).toBeNull();
  });

  describe("useAndChangePassword", () => {
    it("retires a pending email change made before the reset", async () => {
      const userId = await createUser();
      const pending = await prisma.emailChangeRequest.create({
        data: {
          userId,
          newEmail: encryptEmail(`attacker-${randomUUID()}@example.com`),
          tokenHash: randomUUID(),
          expiresAt: new Date(Date.now() + 60_000),
        },
      });
      const token = makeToken({ userId });
      await repository.create(token);

      await repository.useAndChangePassword(
        token.Id,
        token.TokenHash,
        "new-hashed-password",
      );

      const after = await prisma.emailChangeRequest.findUniqueOrThrow({
        where: { id: pending.id },
      });
      expect(after.usedAt).not.toBeNull();
    });

    // A reissue rotates the hash on the same row; the link the caller looked
    // up just before it must not still get in.
    it("refuses a link superseded by a reissue, and an expired one", async () => {
      const userId = await createUser();
      const token = makeToken({ userId });
      await repository.create(token);
      await prisma.passwordResetToken.update({
        where: { id: token.Id.toString() },
        data: { tokenHash: `hash-${randomUUID()}` },
      });

      await expect(
        repository.useAndChangePassword(
          token.Id,
          token.TokenHash,
          "new-hashed-password",
        ),
      ).rejects.toThrow("This reset link is no longer valid.");

      const expired = makeToken({ userId: await createUser() });
      await repository.create(expired);
      await prisma.passwordResetToken.update({
        where: { id: expired.Id.toString() },
        data: { expiresAt: new Date(Date.now() - 1000) },
      });

      await expect(
        repository.useAndChangePassword(
          expired.Id,
          expired.TokenHash,
          "new-hashed-password",
        ),
      ).rejects.toThrow("This reset link is no longer valid.");
    });

    it("marks the token used and updates the user's password", async () => {
      const userId = await createUser();
      const token = makeToken({ userId });
      await repository.create(token);

      await repository.useAndChangePassword(
        token.Id,
        token.TokenHash,
        "new-hashed-password",
      );

      const persistedUser = await prisma.user.findUnique({
        where: { id: userId },
      });
      expect(persistedUser?.password).toBe("new-hashed-password");

      const persistedToken = await repository.findByTokenHash(token.TokenHash);
      expect(persistedToken?.UsedAt).not.toBeNull();
    });

    it("bumps the user's sessionsValidFrom", async () => {
      const userId = await createUser();
      const before = await prisma.user.findUniqueOrThrow({
        where: { id: userId },
      });
      const token = makeToken({ userId });
      await repository.create(token);

      // Wait until the clock has moved past the stored value rather than
      // sleeping a fixed few ms, which can land in the same millisecond.
      while (Date.now() <= before.sessionsValidFrom.getTime()) {
        await new Promise((resolve) => setTimeout(resolve, 1));
      }
      await repository.useAndChangePassword(
        token.Id,
        token.TokenHash,
        "new-hashed-password",
      );

      const after = await prisma.user.findUniqueOrThrow({
        where: { id: userId },
      });
      expect(after.sessionsValidFrom.getTime()).toBeGreaterThan(
        before.sessionsValidFrom.getTime(),
      );
    });

    // Proving control of the mailbox is a stronger claim on the account than
    // any login attempt makes, so it has to lift the lock as well. Otherwise
    // the only escape from a lockout is barred by the lockout: nothing but a
    // successful login clears these counters, and a locked account cannot
    // produce one — the owner would reset their password and still be told
    // "Invalid email or password." until the window ran out.
    it("clears a lockout, so the owner can sign in with the new password", async () => {
      const userId = await createUser();
      await prisma.user.update({
        where: { id: userId },
        data: {
          failedLoginAttempts: 10,
          lockedUntil: new Date(Date.now() + 15 * 60 * 1000),
        },
      });
      const token = makeToken({ userId });
      await repository.create(token);

      await repository.useAndChangePassword(
        token.Id,
        token.TokenHash,
        "new-hashed-password",
      );

      const persistedUser = await prisma.user.findUniqueOrThrow({
        where: { id: userId },
      });
      expect(persistedUser.failedLoginAttempts).toBe(0);
      expect(persistedUser.lockedUntil).toBeNull();
    });

    // A token issued before the account was deleted is still unused and
    // unexpired. Redeeming it must not put a live password on the tombstone
    // row (or revoke anything on its behalf).
    it("rejects a token whose user was deleted, leaving the row untouched", async () => {
      const userId = await createUser();
      const token = makeToken({ userId });
      await repository.create(token);
      const before = await prisma.user.update({
        where: { id: userId },
        data: { deletedAt: new Date() },
      });

      await expect(
        repository.useAndChangePassword(
          token.Id,
          token.TokenHash,
          "new-hashed-password",
        ),
      ).rejects.toThrow("This reset link is no longer valid.");

      const after = await prisma.user.findUnique({ where: { id: userId } });
      expect(after?.password).toBe(before.password);
      const persistedToken = await repository.findByTokenHash(token.TokenHash);
      expect(persistedToken?.UsedAt).toBeNull();
    });

    it("rejects a token whose user is banned", async () => {
      const userId = await createUser();
      const token = makeToken({ userId });
      await repository.create(token);
      const before = await prisma.user.update({
        where: { id: userId },
        data: { bannedAt: new Date() },
      });

      await expect(
        repository.useAndChangePassword(
          token.Id,
          token.TokenHash,
          "new-hashed-password",
        ),
      ).rejects.toThrow("This reset link is no longer valid.");

      const after = await prisma.user.findUnique({ where: { id: userId } });
      expect(after?.password).toBe(before.password);
    });

    it("rejects using an unknown token id", async () => {
      await expect(
        repository.useAndChangePassword(
          PasswordResetTokenId.fromString(randomUUID()),
          "token-hash-placeholder",
          "hashed-password-placeholder",
        ),
      ).rejects.toThrow("This reset link is no longer valid.");
    });

    it("only lets one of two concurrent uses succeed", async () => {
      const userId = await createUser();
      const token = makeToken({ userId });
      await repository.create(token);

      const results = await Promise.allSettled([
        repository.useAndChangePassword(token.Id, token.TokenHash, "hash-a"),
        repository.useAndChangePassword(token.Id, token.TokenHash, "hash-b"),
      ]);

      const fulfilled = results.filter((r) => r.status === "fulfilled");
      const rejected = results.filter((r) => r.status === "rejected");
      expect(fulfilled).toHaveLength(1);
      expect(rejected).toHaveLength(1);
    });
  });
});
