import { randomUUID } from "node:crypto";
import { afterEach, describe, expect, it } from "vitest";
import { EmailChangeRequest, User } from "@campaignos/domain";
import { prisma, PrismaUserRepository } from "@campaignos/database";

import { PrismaEmailChangeRequestRepository } from "./PrismaEmailChangeRequestRepository";

const users = new PrismaUserRepository();
const repository = new PrismaEmailChangeRequestRepository();
const createdUserIds: string[] = [];

afterEach(async () => {
  if (createdUserIds.length > 0) {
    await prisma.emailChangeRequest.deleteMany({
      where: { userId: { in: createdUserIds } },
    });
    await prisma.user.deleteMany({ where: { id: { in: createdUserIds } } });
    createdUserIds.length = 0;
  }
});

async function userWithPendingChange(newEmail: string) {
  const user = User.create({
    email: `old-${randomUUID()}@example.com`,
    password: "secret1-long-enough",
  });
  createdUserIds.push(user.Id.toString());
  await users.create(user);

  const request = EmailChangeRequest.create({
    userId: user.Id,
    newEmail,
    tokenHash: randomUUID(),
    expiresAt: new Date(Date.now() + 60_000),
  });
  await repository.create(request);

  return { user, request };
}

describe("PrismaEmailChangeRequestRepository.useAndChangeEmail", () => {
  it("moves the address onto a live account", async () => {
    const newEmail = `new-${randomUUID()}@example.com`;
    const { user, request } = await userWithPendingChange(newEmail);

    await repository.useAndChangeEmail(request.Id, request.TokenHash);

    expect((await users.findById(user.Id))?.Email).toBe(newEmail);
  });

  it("refuses a link superseded by a reissue", async () => {
    const newEmail = `new-${randomUUID()}@example.com`;
    const { user, request } = await userWithPendingChange(newEmail);
    await prisma.emailChangeRequest.update({
      where: { id: request.Id.toString() },
      data: { tokenHash: randomUUID() },
    });

    await expect(
      repository.useAndChangeEmail(request.Id, request.TokenHash),
    ).rejects.toThrow(/no longer valid/);
    expect((await users.findById(user.Id))?.Email).not.toBe(newEmail);
  });

  // The confirmation link needs no login, so it can be followed after the
  // account is gone. Moving the address onto the deleted row would park it
  // behind the unique emailHash, so nobody could ever register with it.
  it("refuses once the account has been deleted, and leaves the address free", async () => {
    const newEmail = `new-${randomUUID()}@example.com`;
    const { user, request } = await userWithPendingChange(newEmail);
    user.markDeleted();
    await users.update(user);

    await expect(
      repository.useAndChangeEmail(request.Id, request.TokenHash),
    ).rejects.toThrow(/no longer valid/);

    expect(await users.findByEmail(newEmail)).toBeNull();
    const stored = await prisma.emailChangeRequest.findUnique({
      where: { id: request.Id.toString() },
    });
    // Rolled back with the rest of the transaction.
    expect(stored?.usedAt).toBeNull();
  });
});

describe("PrismaEmailChangeRequestRepository credential cross-invalidation", () => {
  it("retires a pending request so its link can no longer move the address", async () => {
    const newEmail = `new-${randomUUID()}@example.com`;
    const { user, request } = await userWithPendingChange(newEmail);

    await repository.invalidateActiveForUser(user.Id);

    await expect(
      repository.useAndChangeEmail(request.Id, request.TokenHash),
    ).rejects.toThrow("This confirmation link is no longer valid.");
    expect((await users.findById(user.Id))?.Email).not.toBe(newEmail);
  });

  it("refuses to revive a request retired after it was read", async () => {
    const newEmail = `new-${randomUUID()}@example.com`;
    const { user } = await userWithPendingChange(newEmail);
    const stale = (await repository.findActiveByUserId(user.Id))!;

    await repository.invalidateActiveForUser(user.Id);
    stale.reissue(newEmail, randomUUID(), new Date(Date.now() + 60_000));

    await expect(repository.update(stale)).rejects.toThrow("no longer valid");
    expect(await repository.findActiveByUserId(user.Id)).toBeNull();
  });

  // Reset links already mailed to the old address must die with it.
  it("retires unused password-reset tokens when the address moves", async () => {
    const { user, request } = await userWithPendingChange(
      `new-${randomUUID()}@example.com`,
    );
    const reset = await prisma.passwordResetToken.create({
      data: {
        userId: user.Id.toString(),
        tokenHash: randomUUID(),
        expiresAt: new Date(Date.now() + 60_000),
      },
    });

    await repository.useAndChangeEmail(request.Id, request.TokenHash);

    const after = await prisma.passwordResetToken.findUniqueOrThrow({
      where: { id: reset.id },
    });
    expect(after.usedAt).not.toBeNull();
  });
});
