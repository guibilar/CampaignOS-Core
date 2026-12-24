// The re-auth lockout end to end against a real row: the attempt is reserved
// under a row lock before the bcrypt compare, so a burst of parallel guesses
// from a stolen session gets at most LOCKOUT_ATTEMPTS compares — and login's
// lockout, which anyone can trip, never blocks the signed-in owner.
import { afterEach, describe, expect, it } from "vitest";
import { randomUUID } from "node:crypto";
import { genSaltSync, hashSync } from "bcrypt-ts";
import { AuthenticationError, RateLimitError, User } from "@campaignos/domain";
import { PrismaUserRepository, prisma } from "@campaignos/database";

import { LOCKOUT_ATTEMPTS, LOCKOUT_MS } from "../../../config/env";
import { AccountService } from "./AccountService";

const PASSWORD = "the-real-password-123";
const repository = new PrismaUserRepository();
const service = new AccountService(
  repository,
  {} as never,
  {} as never,
  {} as never,
  {} as never,
);
const ids: string[] = [];

afterEach(async () => {
  await prisma.user.deleteMany({ where: { id: { in: ids } } });
  ids.length = 0;
});

async function createUser(): Promise<User> {
  const user = User.create({
    email: `reauth-${randomUUID()}@example.com`,
    password: hashSync(PASSWORD, genSaltSync(4)),
  });
  ids.push(user.Id.toString());
  await repository.create(user);
  return user;
}

describe("AccountService re-auth lockout (Postgres)", () => {
  it("compares at most LOCKOUT_ATTEMPTS of a parallel burst of guesses", async () => {
    const user = await createUser();
    const burst = LOCKOUT_ATTEMPTS + 8;

    const results = await Promise.allSettled(
      Array.from({ length: burst }, () =>
        service.verifyCurrentPassword(user.Id.toString(), "wrong-guess-xyz"),
      ),
    );
    const reasons = results.map((result) =>
      result.status === "rejected" ? result.reason : null,
    );

    expect(
      reasons.filter((reason) => reason instanceof AuthenticationError),
    ).toHaveLength(LOCKOUT_ATTEMPTS);
    expect(
      reasons.filter((reason) => reason instanceof RateLimitError),
    ).toHaveLength(burst - LOCKOUT_ATTEMPTS);

    // Locked now, even for the right password…
    await expect(
      service.verifyCurrentPassword(user.Id.toString(), PASSWORD),
    ).rejects.toThrow(RateLimitError);

    // …and every compared miss also counted toward login's lockout.
    const found = await repository.findById(user.Id);
    expect(found?.FailedLoginAttempts).toBe(LOCKOUT_ATTEMPTS);
    expect(found?.isReauthLockedOut()).toBe(true);
  });

  it("lets the owner re-authenticate while login is locked", async () => {
    const user = await createUser();
    for (let i = 0; i < LOCKOUT_ATTEMPTS; i += 1) {
      await repository.registerFailedLogin(
        user.Id,
        LOCKOUT_ATTEMPTS,
        LOCKOUT_MS,
      );
    }
    expect((await repository.findById(user.Id))?.isLockedOut()).toBe(true);

    await service.verifyCurrentPassword(user.Id.toString(), PASSWORD);

    // Login's lock is left as it was: re-auth only clears its own counter.
    const found = await repository.findById(user.Id);
    expect(found?.isLockedOut()).toBe(true);
    expect(found?.FailedReauthAttempts).toBe(0);
  });

  it("a correct password resets the re-auth counter", async () => {
    const user = await createUser();
    await expect(
      service.verifyCurrentPassword(user.Id.toString(), "wrong-guess-xyz"),
    ).rejects.toThrow(AuthenticationError);
    expect((await repository.findById(user.Id))?.FailedReauthAttempts).toBe(1);

    await service.verifyCurrentPassword(user.Id.toString(), PASSWORD);

    const found = await repository.findById(user.Id);
    expect(found?.FailedReauthAttempts).toBe(0);
    expect(found?.FailedLoginAttempts).toBe(1);
  });
});
