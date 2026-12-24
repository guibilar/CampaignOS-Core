import { User } from "@campaignos/domain";

export interface TokenClaims {
  sub: string;
  issuedAt: number;
  /**
   * Millisecond-resolution issued-at, from the token's custom `iatMs` claim.
   *
   * The standard JWT `iat` (issuedAt above) is whole seconds, which is too
   * coarse to separate a token minted in the same wall-clock second as the
   * credential change that bumped sessionsValidFrom from one minted just
   * before it. issueToken now stamps Date.now() here so revocation can be
   * decided at full millisecond precision.
   *
   * Optional: tokens minted before this claim existed are still in flight
   * (8h lifetime), and resolveSessionUser falls back to the floored-second
   * comparison when it is absent.
   */
  issuedAtMs?: number;
  /**
   * The token's `exp`, in seconds. jwt.verify enforces it when a context is
   * built, but a WebSocket subscription keeps its connect-time context for as
   * long as the socket lives — so without re-checking it here, a tab opened
   * just before the 8h expiry kept receiving chat, rolls and timers
   * indefinitely. Optional only so hand-built claims in tests need not carry
   * it; every verified token does.
   */
  expiresAt?: number;
}

/**
 * Decides whether a verified token still corresponds to a usable session.
 *
 * Lives in its own module rather than in context.ts because both entry
 * points need it — createContext for GraphQL, and the /uploads/ static
 * handler — and context.ts instantiates every service singleton at import
 * time. Importing it just to reach this pure function would drag that whole
 * graph (and a mock of @campaignos/database) into anything that needs it.
 *
 * This is the whole revocation mechanism. There is no session table — the
 * user row is re-fetched on every request and the answer re-derived from it,
 * so a ban (or a credential change) takes effect on the very next request
 * rather than at the next login. Any route that authenticates a caller has
 * to run this, or it keeps honouring tokens the rest of the system has
 * already disowned.
 */
/**
 * The account's half of "may this request proceed", independent of which
 * kind of credential was presented.
 *
 * Split out because there are now two credential types — JWT sessions and
 * API tokens — and only the *credential* half differs between them. A ban or
 * a soft-delete disowns the account itself, so it has to reject both, and
 * duplicating the check would mean one of the two copies eventually drifting
 * into serving a banned user. Every caller that authenticates somebody must
 * run this.
 */
export function resolveUsableAccount(fetchedUser: User | null): User | null {
  if (!fetchedUser) {
    return null;
  }

  if (fetchedUser.isBanned() || fetchedUser.isDeleted()) {
    return null;
  }

  return fetchedUser;
}

export function resolveSessionUser(
  fetchedUser: User | null,
  claims: TokenClaims | null,
): User | null {
  if (!claims) {
    return null;
  }

  if (claims.expiresAt !== undefined && Date.now() >= claims.expiresAt * 1000) {
    return null;
  }

  const user = resolveUsableAccount(fetchedUser);

  if (!user) {
    return null;
  }

  // Preferred path: the token carries a millisecond-resolution issued-at.
  // Compare it directly against sessionsValidFrom at full precision. The
  // token re-issued immediately after a bump gets iatMs === validFrom, so
  // `iatMs < validFrom` is false and it is correctly still accepted; any
  // token minted even 1ms earlier is revoked. This closes the sub-second
  // window the floored-second comparison below leaves open.
  if (typeof claims.issuedAtMs === "number") {
    if (claims.issuedAtMs < user.SessionsValidFrom.getTime()) {
      return null;
    }

    return user;
  }

  // Legacy fallback for tokens minted before the iatMs claim existed (still
  // valid for up to 8h). JWT `iat` only has 1-second resolution (it's whole
  // seconds, not ms), so comparing it against a millisecond-precision
  // sessionsValidFrom could spuriously reject a token issued in the very
  // same second as the change (e.g. the token minted immediately after
  // registration, which itself sets sessionsValidFrom, or the one re-issued
  // by changePassword). Flooring to the second before comparing removes that
  // false positive without weakening the check — a credential change always
  // invalidates every session from a strictly earlier second.
  const validFromSeconds = Math.floor(user.SessionsValidFrom.getTime() / 1000);

  if (claims.issuedAt < validFromSeconds) {
    return null;
  }

  return user;
}
