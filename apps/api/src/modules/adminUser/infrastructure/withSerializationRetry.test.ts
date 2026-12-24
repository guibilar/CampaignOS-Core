import { describe, expect, it, vi } from "vitest";
import { ValidationError } from "@campaignos/domain";
import { Prisma } from "@campaignos/database";

import { withSerializationRetry } from "./PrismaAdminAuditRepository";

function serializationFailure() {
  return new Prisma.PrismaClientKnownRequestError("conflict", {
    code: "P2034",
    clientVersion: "test",
  });
}

describe("withSerializationRetry", () => {
  it("retries a serialization abort and returns the retried result", async () => {
    const run = vi
      .fn()
      .mockRejectedValueOnce(serializationFailure())
      .mockResolvedValueOnce(true);

    await expect(withSerializationRetry(run)).resolves.toBe(true);
    expect(run).toHaveBeenCalledTimes(2);
  });

  it("turns a conflict that never clears into a validation error, not a 500", async () => {
    const run = vi.fn().mockRejectedValue(serializationFailure());

    await expect(withSerializationRetry(run, 3)).rejects.toBeInstanceOf(
      ValidationError,
    );
    expect(run).toHaveBeenCalledTimes(3);
  });

  it("does not retry other errors", async () => {
    const run = vi.fn().mockRejectedValue(new Error("boom"));

    await expect(withSerializationRetry(run)).rejects.toThrow("boom");
    expect(run).toHaveBeenCalledTimes(1);
  });
});
