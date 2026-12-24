export interface RateLimitResult {
  allowed: boolean;
  /** Milliseconds until the current window expires. */
  retryAfterMs: number;
}

/**
 * Fixed-window counter, behind an interface so the storage can change
 * without touching a single resolver.
 */
export interface RateLimiter {
  consume(
    key: string,
    limit: number,
    windowMs: number,
  ): Promise<RateLimitResult>;
}

interface Bucket {
  count: number;
  expiresAt: number;
}

/**
 * In-process implementation. Deliberately not Redis: docker-compose runs a
 * single api container with no Redis service, and every required() env var
 * is a fail-fast boot dependency for the whole stack — that is a lot of new
 * operational surface for one replica.
 *
 * Counters are lost on restart, which is acceptable because the durable
 * half of the defense lives on the User row (failedLoginAttempts /
 * lockedUntil). This layer absorbs bursts; that one is what actually stops
 * a sustained attack on a specific account.
 *
 * If a second replica ever appears, a RedisRateLimiter drops in here.
 */
export class InMemoryRateLimiter implements RateLimiter {
  private readonly buckets = new Map<string, Bucket>();

  constructor(
    /**
     * Hard cap on tracked keys. Without it an IP-keyed map is itself a
     * memory-exhaustion vector: an attacker rotating source addresses would
     * grow it without bound.
     */
    private readonly maxKeys = 10_000,
  ) {}

  async consume(
    key: string,
    limit: number,
    windowMs: number,
  ): Promise<RateLimitResult> {
    const now = Date.now();
    this.evictExpired(now);

    const existing = this.buckets.get(key);

    if (!existing || existing.expiresAt <= now) {
      // Only enforce the cap when adding a genuinely new key, so an
      // established bucket is never dropped to make room.
      if (!existing && this.buckets.size >= this.maxKeys) {
        this.evictLeastConstraining();
      }
      this.buckets.set(key, { count: 1, expiresAt: now + windowMs });
      return { allowed: true, retryAfterMs: 0 };
    }

    existing.count += 1;

    if (existing.count > limit) {
      return { allowed: false, retryAfterMs: existing.expiresAt - now };
    }

    return { allowed: true, retryAfterMs: 0 };
  }

  /** Swept on write rather than on a timer, so an idle process does no work. */
  private evictExpired(now: number): void {
    for (const [key, bucket] of this.buckets) {
      if (bucket.expiresAt <= now) {
        this.buckets.delete(key);
      }
    }
  }

  /**
   * Drops the bucket whose loss restricts the fewest callers: fewest hits
   * first, soonest to expire as the tiebreak.
   *
   * Deliberately not "the oldest by insertion order", which is what a Map's
   * own iteration order gives you. Buckets are inserted in first-seen order,
   * so the entry an attacker most wants gone — the one counting their
   * attempts against a specific account — is among the first created and so
   * the first evicted. Flooding the map with fresh keys would then reset it,
   * turning the memory cap into a way to clear your own counter.
   *
   * Ordering by expiry alone does not fix that: buckets created in the same
   * millisecond share an expiry, and under a flood most of them do, so the
   * tie falls back to insertion order and the same bypass returns. Counting
   * hits is what actually closes it — a flood of single-hit keys can never
   * displace an exhausted one, and making the flood's own buckets expensive
   * to prefer means sending the very requests the limiter exists to charge
   * for.
   */
  private evictLeastConstraining(): void {
    let candidateKey: string | null = null;
    let candidateCount = Infinity;
    let candidateExpiry = Infinity;

    for (const [key, bucket] of this.buckets) {
      if (
        bucket.count < candidateCount ||
        (bucket.count === candidateCount && bucket.expiresAt < candidateExpiry)
      ) {
        candidateKey = key;
        candidateCount = bucket.count;
        candidateExpiry = bucket.expiresAt;
      }
    }

    if (candidateKey !== null) {
      this.buckets.delete(candidateKey);
    }
  }
}
