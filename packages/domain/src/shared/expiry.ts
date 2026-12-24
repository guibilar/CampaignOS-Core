/**
 * The one expiry rule for every credential in the domain — invites, reset and
 * confirmation links, API tokens, OAuth codes.
 *
 * A credential is dead AT its expiry instant, not one millisecond after it:
 * `expiresAt` is the first moment it no longer works. Takes `now` rather than
 * reading the clock so one instant is shared across a request and the boundary
 * is testable without fake timers.
 */
export function isExpiredAt(expiresAt: Date, now: Date): boolean {
  return expiresAt.getTime() <= now.getTime();
}
