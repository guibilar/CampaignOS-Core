import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { InMemoryRateLimiter } from "./rateLimit";

const WINDOW_MS = 60_000;

describe("InMemoryRateLimiter", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-01-01T00:00:00Z"));
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("allows requests up to the limit", async () => {
    const limiter = new InMemoryRateLimiter();

    for (let i = 0; i < 3; i += 1) {
      const result = await limiter.consume("key", 3, WINDOW_MS);
      expect(result.allowed).toBe(true);
    }
  });

  it("rejects once the limit is exceeded", async () => {
    const limiter = new InMemoryRateLimiter();
    for (let i = 0; i < 3; i += 1) {
      await limiter.consume("key", 3, WINDOW_MS);
    }

    const result = await limiter.consume("key", 3, WINDOW_MS);

    expect(result.allowed).toBe(false);
    expect(result.retryAfterMs).toBeGreaterThan(0);
    expect(result.retryAfterMs).toBeLessThanOrEqual(WINDOW_MS);
  });

  it("keeps separate counts per key", async () => {
    const limiter = new InMemoryRateLimiter();
    await limiter.consume("a", 1, WINDOW_MS);

    await expect(limiter.consume("b", 1, WINDOW_MS)).resolves.toMatchObject({
      allowed: true,
    });
  });

  it("starts a fresh window once the old one expires", async () => {
    const limiter = new InMemoryRateLimiter();
    await limiter.consume("key", 1, WINDOW_MS);
    expect((await limiter.consume("key", 1, WINDOW_MS)).allowed).toBe(false);

    vi.advanceTimersByTime(WINDOW_MS + 1);

    expect((await limiter.consume("key", 1, WINDOW_MS)).allowed).toBe(true);
  });

  // An IP-keyed map that only ever grows is itself a memory-exhaustion
  // vector for an attacker rotating source addresses.
  it("bounds the number of tracked keys", async () => {
    const limiter = new InMemoryRateLimiter(5);

    for (let i = 0; i < 50; i += 1) {
      await limiter.consume(`key-${i}`, 10, WINDOW_MS);
    }

    // The oldest entries are evicted, so an early key behaves as brand new.
    const result = await limiter.consume("key-0", 10, WINDOW_MS);
    expect(result.allowed).toBe(true);
  });

  // The key-count cap must not double as a way to clear your own counter.
  // Evicting in insertion order would do exactly that: the bucket counting
  // an attacker's attempts is among the first created, so flooding the map
  // with fresh keys would push it out and reset the count.
  it("does not evict an exhausted bucket when flooded with new keys", async () => {
    const limiter = new InMemoryRateLimiter(5);

    // Burn the victim's bucket first, so it is both the oldest by insertion
    // order and the one worth protecting.
    await limiter.consume("login:email:victim", 1, WINDOW_MS);
    expect(
      (await limiter.consume("login:email:victim", 1, WINDOW_MS)).allowed,
    ).toBe(false);

    // Every one of these is created later, and so expires later.
    for (let i = 0; i < 50; i += 1) {
      await limiter.consume(`flood-${i}`, 10, WINDOW_MS);
    }

    expect(
      (await limiter.consume("login:email:victim", 1, WINDOW_MS)).allowed,
    ).toBe(false);
  });

  it("sweeps expired buckets rather than leaking them", async () => {
    const limiter = new InMemoryRateLimiter(5);

    for (let i = 0; i < 5; i += 1) {
      await limiter.consume(`old-${i}`, 10, WINDOW_MS);
    }
    vi.advanceTimersByTime(WINDOW_MS + 1);

    // With the old window elapsed, new keys are admitted without evicting
    // one another — the expired ones were reclaimed first.
    for (let i = 0; i < 5; i += 1) {
      await limiter.consume(`new-${i}`, 2, WINDOW_MS);
    }
    expect((await limiter.consume("new-0", 2, WINDOW_MS)).allowed).toBe(true);
  });
});
