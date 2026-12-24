import { createHash } from "node:crypto";

import { RateLimitError } from "@campaignos/domain";

import type { GraphQLContext } from "./context";
import {
  AUTH_EMAIL_RATE_LIMIT,
  AUTH_RATE_LIMIT,
  AUTH_RATE_WINDOW_MS,
  CLONE_RATE_LIMIT,
  CLONE_RATE_WINDOW_MS,
  UPLOAD_RATE_LIMIT,
  UPLOAD_RATE_WINDOW_MS,
} from "../config/env";

export interface RateLimitBucket {
  /** Distinguishes buckets from different call sites sharing a key value. */
  scope: string;
  /** The value being limited — an IP, a submitted email, an invite token. */
  value: string;
  limit: number;
  windowMs: number;
}

/**
 * Values longer than this are stored as a digest rather than verbatim.
 *
 * Bucket values are caller-supplied (a submitted email, an invite token) and
 * the limiter runs before any service validates them, so a verbatim key could
 * be as large as the request body — and every bucket is consumed even after
 * one refuses, so each such request parked a multi-megabyte key in the
 * limiter's map for the whole window. The limiter bounds its key COUNT, not
 * their bytes. Short values stay readable, which is every honest IP, email
 * and token.
 */
const MAX_VERBATIM_KEY_VALUE_LENGTH = 128;

function bucketKeyValue(value: string): string {
  if (value.length <= MAX_VERBATIM_KEY_VALUE_LENGTH) return value;
  return `#${createHash("sha256").update(value).digest("hex")}`;
}

/**
 * Rejects the request when any of the given buckets is exhausted.
 *
 * A plain function called at the top of a resolver, alongside
 * requireCurrentUser — authorization and throttling in this codebase are
 * explicit calls, not schema directives or transport plugins.
 *
 * Every bucket is consumed even after one fails, so a caller can't keep one
 * counter artificially low by tripping another first.
 */
export async function requireWithinRateLimit(
  context: GraphQLContext,
  buckets: RateLimitBucket[],
): Promise<void> {
  let worstRetryAfterMs = 0;

  for (const bucket of buckets) {
    const result = await context.rateLimiter.consume(
      `${bucket.scope}:${bucketKeyValue(bucket.value)}`,
      bucket.limit,
      bucket.windowMs,
    );

    if (!result.allowed) {
      worstRetryAfterMs = Math.max(worstRetryAfterMs, result.retryAfterMs);
    }
  }

  if (worstRetryAfterMs > 0) {
    throw new RateLimitError(
      "Too many attempts. Please try again later.",
      worstRetryAfterMs,
    );
  }
}

/**
 * The buckets every current-password re-authentication spends, whichever
 * endpoint it arrives through: changePassword, requestEmailChange,
 * deleteMyAccount, createApiToken and approveOAuthAuthorization.
 *
 * Each of those had its own scopes and nothing in common, so a stolen session
 * could spread its guesses across five budgets — roughly five times login's,
 * and more again by rotating source IPs. These scopes are named for the act
 * (re-authenticating) rather than the endpoint, so the five share one budget
 * per account (and one per account+source). Spread into the endpoint's own
 * bucket list, never called on its own, so a single requireWithinRateLimit
 * call consumes them all. The account lockout behind
 * AccountService.assertCurrentPassword is the hard bound; this absorbs bursts.
 */
export function reauthRateLimitBuckets(
  context: GraphQLContext,
  userId: string,
): RateLimitBucket[] {
  return [
    {
      // clientIp is server-derived and can't contain the separator.
      scope: "reauth:ip+user",
      value: `${context.clientIp}|${userId}`,
      limit: AUTH_RATE_LIMIT,
      windowMs: AUTH_RATE_WINDOW_MS,
    },
    {
      scope: "reauth:user",
      value: userId,
      limit: AUTH_EMAIL_RATE_LIMIT,
      windowMs: AUTH_RATE_WINDOW_MS,
    },
  ];
}

/**
 * The shared throttle for every upload mutation.
 *
 * A named helper rather than the bucket list repeated at each of the five
 * call sites (avatar, entity image, map image, theme background, note
 * attachment): they are one policy, not five, and the interesting property
 * is that a caller cannot dodge it by rotating between them — the scope is
 * "upload", not "uploadAvatar".
 *
 * Keyed on the user as well as the IP because these are all authenticated,
 * and an account behind a shared NAT should not be able to spend a
 * colleague's budget.
 */
export async function requireWithinUploadRateLimit(
  context: GraphQLContext,
  userId: string,
): Promise<void> {
  await requireWithinRateLimit(context, [
    {
      scope: "upload:user",
      value: userId,
      limit: UPLOAD_RATE_LIMIT,
      windowMs: UPLOAD_RATE_WINDOW_MS,
    },
    {
      scope: "upload:ip",
      value: context.clientIp,
      limit: UPLOAD_RATE_LIMIT,
      windowMs: UPLOAD_RATE_WINDOW_MS,
    },
  ]);
}

/**
 * The throttle for the campaign/scenario clone mutations
 * (createCampaignFromScenario, copyCampaignAsScenario). Cloning fans out
 * into an unbounded number of row inserts and file copies, so it is capped
 * on its own tight budget — keyed on user and IP for the same shared-NAT
 * reason as uploads.
 */
export async function requireWithinCloneRateLimit(
  context: GraphQLContext,
  userId: string,
): Promise<void> {
  await requireWithinRateLimit(context, [
    {
      scope: "clone:user",
      value: userId,
      limit: CLONE_RATE_LIMIT,
      windowMs: CLONE_RATE_WINDOW_MS,
    },
    {
      scope: "clone:ip",
      value: context.clientIp,
      limit: CLONE_RATE_LIMIT,
      windowMs: CLONE_RATE_WINDOW_MS,
    },
  ]);
}
