import { User, ValidationError } from "@campaignos/domain";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { Prisma } from "../../generated/prisma/client";

// Unit test (no Postgres): the last-SysAdmin guard counts active admins across
// the whole User table, so an integration test can only exercise the refusal
// on a database with no other active admin — never true on a seeded local
// database, and racy in CI where other suites create admins concurrently. A
// fake transaction pins the counts the guard sees instead.
const tx = {
  user: {
    findFirst: vi.fn(),
    count: vi.fn(),
    update: vi.fn(),
  },
  campaignMember: { count: vi.fn() },
  sheetChangeRequest: { updateMany: vi.fn() },
  // The account row lock softDeleteAccount takes first.
  $queryRaw: vi.fn().mockResolvedValue([]),
};
const transaction = vi.fn();

vi.mock("../../client", () => ({
  prisma: { $transaction: (...args: unknown[]) => transaction(...args) },
}));

const { PrismaUserRepository } = await import("./PrismaUserRepository");

function admin(): User {
  const user = User.create({
    email: "admin@example.com",
    password: "secret1-long-enough",
  });
  user.promoteToSysAdmin();
  return user;
}

function serializationFailure(): Prisma.PrismaClientKnownRequestError {
  return new Prisma.PrismaClientKnownRequestError("could not serialize", {
    code: "P2034",
    clientVersion: "test",
  });
}

describe("PrismaUserRepository last-SysAdmin guards", () => {
  const repository = new PrismaUserRepository();

  beforeEach(() => {
    vi.clearAllMocks();
    transaction.mockImplementation((fn: (client: typeof tx) => unknown) =>
      fn(tx),
    );
    tx.user.findFirst.mockResolvedValue({ id: "target" });
    tx.campaignMember.count.mockResolvedValue(0);
  });

  it("refuses to demote the last active SysAdmin", async () => {
    tx.user.count.mockResolvedValue(1);
    const target = admin();
    target.demoteToUser();

    await expect(repository.demoteIfNotLastSysAdmin(target)).resolves.toBe(
      false,
    );
    expect(tx.user.update).not.toHaveBeenCalled();
  });

  it("demotes when another active SysAdmin remains", async () => {
    tx.user.count.mockResolvedValue(2);
    const target = admin();
    target.demoteToUser();

    await expect(repository.demoteIfNotLastSysAdmin(target)).resolves.toBe(
      true,
    );
    expect(tx.user.update).toHaveBeenCalledOnce();
  });

  it("refuses to delete the last active SysAdmin", async () => {
    tx.user.count.mockResolvedValue(1);
    const target = admin();
    target.demoteToUser();
    target.markDeleted();

    await expect(repository.softDeleteIfNotLastSysAdmin(target)).resolves.toBe(
      false,
    );
    expect(tx.user.update).not.toHaveBeenCalled();
  });

  it("retries a demote aborted by a serialization failure", async () => {
    tx.user.count.mockResolvedValue(2);
    transaction
      .mockRejectedValueOnce(serializationFailure())
      .mockImplementationOnce((fn: (client: typeof tx) => unknown) => fn(tx));
    const target = admin();
    target.demoteToUser();

    await expect(repository.demoteIfNotLastSysAdmin(target)).resolves.toBe(
      true,
    );
    expect(transaction).toHaveBeenCalledTimes(2);
  });

  it("gives up on a demote after repeated serialization failures", async () => {
    transaction.mockRejectedValue(serializationFailure());
    const target = admin();
    target.demoteToUser();

    await expect(
      repository.demoteIfNotLastSysAdmin(target),
    ).rejects.toBeInstanceOf(ValidationError);
    expect(transaction).toHaveBeenCalledTimes(3);
  });
});
