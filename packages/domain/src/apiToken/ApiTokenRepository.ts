import { ApiToken } from "./ApiToken";
import { ApiTokenId } from "./ApiTokenId";
import { UserId } from "../user";
import { OAuthClientId } from "../oauth/OAuthClientId";

/** One read of a user's live tokens, saying whether more existed. */
export interface ApiTokenListing {
  tokens: ApiToken[];
  /**
   * True when the user holds more live tokens than were returned. Never a
   * silent cap: the owner is told the list is partial and offered the
   * bulk revocations, which reach every row regardless of the limit.
   */
  truncated: boolean;
}

export interface ApiTokenRepository {
  findById(id: ApiTokenId): Promise<ApiToken | null>;

  /**
   * The authentication lookup. Takes the hash rather than the plaintext so
   * the plaintext never reaches the persistence layer at all — hashing stays
   * in the service, and this interface cannot be misused into storing one.
   */
  findByTokenHash(tokenHash: string): Promise<ApiToken | null>;

  /**
   * The user's live tokens — unrevoked and unexpired at `now` — newest first,
   * at most `limit` of them.
   *
   * Live only. This used to list every row the user had ever held, revoked
   * included, capped at the newest few hundred: OAuth grants mint a
   * non-expiring token per approval, so a well-used client pushed older,
   * still-working tokens past the cap, where the account page could no
   * longer show (and so no longer revoke) them.
   */
  listLiveByUser(
    userId: UserId,
    now: Date,
    limit: number,
  ): Promise<ApiTokenListing>;

  /**
   * Revokes every live token this user holds for one OAuth client. Returns
   * how many were revoked. A client has no row-level cap on how many tokens
   * it accumulates (one per approval), so this is the lever that always
   * reaches all of them.
   */
  revokeAllForClient(
    userId: UserId,
    clientId: OAuthClientId,
    revokedAt: Date,
  ): Promise<number>;

  /**
   * Revokes every live token this user holds. Returns how many were revoked.
   *
   * The lever account recovery needs. An API token deliberately survives an
   * ordinary password change — it is a standing integration credential, not a
   * session — but a password *reset* is the "I think I was compromised"
   * signal, and before this there was no way to act on it: the three levers a
   * user reaches for (logout, change password, reset password) all only bump
   * sessionsValidFrom, which by construction does not touch ApiToken.revokedAt.
   * An attacker with a borrowed cookie could mint a never-expiring token and
   * keep full API access through every remediation the product offers.
   */
  revokeAllForUser(userId: UserId, revokedAt: Date): Promise<number>;

  create(token: ApiToken): Promise<void>;

  /**
   * create(), but only while the owner's account is still the one the caller
   * authenticated against: not banned, not deleted, and sessionsValidFrom
   * still `ownerSessionsValidFrom`. Returns false, writing nothing, otherwise.
   *
   * The check and the insert share a transaction holding a lock on the
   * owner's row, which is what closes the race with a password reset or a
   * ban. Each of those bumps sessionsValidFrom and then revokes every token
   * that exists; a token inserted in between was neither revoked (it did not
   * exist yet) nor refused (its mint checked the account before the bump).
   * Under the lock, either the bump lands first and this refuses, or the
   * insert commits first and the revocation that follows sees it.
   */
  createForCurrentOwner(
    token: ApiToken,
    ownerSessionsValidFrom: Date,
  ): Promise<boolean>;

  update(token: ApiToken): Promise<void>;

  /**
   * Stamps lastUsedAt without reading or writing anything else.
   *
   * Separate from update() because it runs on every authenticated request
   * and is deliberately fire-and-forget: a failure here must never fail the
   * request it is decorating, and a full aggregate write would race with any
   * concurrent revoke().
   */
  touchLastUsedAt(id: ApiTokenId, usedAt: Date): Promise<void>;
}
