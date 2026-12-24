import { describe, expect, it, vi } from "vitest";
import {
  RateLimitError,
  SearchQuery,
  ValidationError,
} from "@campaignos/domain";

const transaction = vi.fn();
vi.mock("@campaignos/database", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@campaignos/database")>();
  return {
    ...actual,
    prisma: { $transaction: (...args: unknown[]) => transaction(...args) },
  };
});

const { PrismaSearchRepository, isPoolExhausted, isStatementTimeout } =
  await import("./PrismaSearchRepository");

const scope = { viewerUserId: "user-1", storytellerTier: true };

function search() {
  return new PrismaSearchRepository().searchEntities(
    "campaign-1",
    SearchQuery.parse("cult"),
    10,
    0,
    scope,
  );
}

const poolExhausted = Object.assign(
  new Error(
    "Transaction API error: Unable to start a transaction in the given time.",
  ),
  { code: "P2028" },
);
const transactionExpired = Object.assign(
  new Error(
    "Transaction API error: Transaction already closed: A query cannot be executed on an expired transaction.",
  ),
  { code: "P2028" },
);

describe("PrismaSearchRepository error mapping", () => {
  it("tells pool exhaustion apart from a timed-out query", () => {
    expect(isPoolExhausted(poolExhausted)).toBe(true);
    expect(isPoolExhausted(transactionExpired)).toBe(false);
    expect(
      isPoolExhausted({
        code: "P2002",
        message: "Unable to start a transaction",
      }),
    ).toBe(false);
    expect(isPoolExhausted(null)).toBe(false);
    expect(isStatementTimeout(transactionExpired)).toBe(true);
  });

  // No pooled connection within maxWait is the server being busy: retryable,
  // and not a reason to tell anyone their query was too broad.
  it("answers pool exhaustion as a retryable busy error", async () => {
    transaction.mockRejectedValueOnce(poolExhausted);

    const error = await search().catch((caught: unknown) => caught);

    expect(error).toBeInstanceOf(RateLimitError);
    expect((error as RateLimitError).message).toMatch(/busy/i);
    expect((error as RateLimitError).retryAfterMs).toBeGreaterThan(0);
  });

  it("still answers a timed-out query as too broad", async () => {
    transaction.mockRejectedValueOnce(transactionExpired);

    await expect(search()).rejects.toThrow(ValidationError);
    transaction.mockRejectedValueOnce(
      Object.assign(new Error("canceling statement due to statement timeout"), {
        meta: { code: "57014" },
      }),
    );
    await expect(search()).rejects.toThrow(/took too long/);
  });
});
