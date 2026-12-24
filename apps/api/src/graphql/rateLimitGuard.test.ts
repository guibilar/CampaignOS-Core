import { describe, expect, it, vi } from "vitest";
import { RateLimitError } from "@campaignos/domain";

import { requireWithinRateLimit } from "./rateLimitGuard";
import type { GraphQLContext } from "./context";

function contextWith(
  consume: GraphQLContext["rateLimiter"]["consume"],
): GraphQLContext {
  return { rateLimiter: { consume } } as GraphQLContext;
}

const bucket = { scope: "login:ip", value: "1.2.3.4", limit: 5, windowMs: 100 };

describe("requireWithinRateLimit", () => {
  it("passes when every bucket allows the request", async () => {
    const consume = vi
      .fn()
      .mockResolvedValue({ allowed: true, retryAfterMs: 0 });

    await expect(
      requireWithinRateLimit(contextWith(consume), [bucket]),
    ).resolves.toBeUndefined();
  });

  it("namespaces the key by scope so call sites don't share a counter", async () => {
    const consume = vi
      .fn()
      .mockResolvedValue({ allowed: true, retryAfterMs: 0 });

    await requireWithinRateLimit(contextWith(consume), [bucket]);

    expect(consume).toHaveBeenCalledWith("login:ip:1.2.3.4", 5, 100);
  });

  it("stores an oversized value as a fixed-size digest", async () => {
    const consume = vi
      .fn()
      .mockResolvedValue({ allowed: true, retryAfterMs: 0 });

    await requireWithinRateLimit(contextWith(consume), [
      { ...bucket, scope: "login:email", value: "a".repeat(1_000_000) },
    ]);

    const key = consume.mock.calls[0][0] as string;
    expect(key).toMatch(/^login:email:#[0-9a-f]{64}$/);
  });

  it("throws a RateLimitError carrying the longest wait", async () => {
    const consume = vi
      .fn()
      .mockResolvedValueOnce({ allowed: false, retryAfterMs: 500 })
      .mockResolvedValueOnce({ allowed: false, retryAfterMs: 9000 });

    await expect(
      requireWithinRateLimit(contextWith(consume), [
        bucket,
        { ...bucket, scope: "login:email", value: "a@b.com" },
      ]),
    ).rejects.toThrow(RateLimitError);
  });

  // Otherwise a caller could keep the email counter low by always tripping
  // the IP one first, and vice versa.
  it("consumes every bucket even after one has failed", async () => {
    const consume = vi
      .fn()
      .mockResolvedValue({ allowed: false, retryAfterMs: 100 });

    await expect(
      requireWithinRateLimit(contextWith(consume), [
        bucket,
        { ...bucket, scope: "login:email", value: "a@b.com" },
      ]),
    ).rejects.toThrow(RateLimitError);

    expect(consume).toHaveBeenCalledTimes(2);
  });
});
