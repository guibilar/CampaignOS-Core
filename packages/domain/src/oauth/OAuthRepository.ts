import type { ApiToken } from "../apiToken/ApiToken";
import { OAuthAuthorizationCode } from "./OAuthAuthorizationCode";
import { OAuthClient } from "./OAuthClient";
import { OAuthClientId } from "./OAuthClientId";

export interface OAuthClientRepository {
  findById(id: OAuthClientId): Promise<OAuthClient | null>;

  create(client: OAuthClient): Promise<void>;
}

export interface OAuthAuthorizationCodeRepository {
  /**
   * The redemption lookup. Takes the hash rather than the plaintext, so the
   * plaintext never reaches the persistence layer and this interface cannot
   * be misused into storing one — same rule as ApiTokenRepository.
   */
  findByCodeHash(codeHash: string): Promise<OAuthAuthorizationCode | null>;

  create(code: OAuthAuthorizationCode): Promise<void>;

  update(code: OAuthAuthorizationCode): Promise<void>;

  /**
   * Writes the consume of `code` (already marked with redeemFor(token.Id))
   * and inserts `token`, in one transaction, conditional on the code still
   * being unconsumed — OAuthAuthorizationCodeAlreadyUsedError otherwise, with
   * no token written.
   *
   * One transaction so there is no instant at which the code reads as spent
   * but the token it names does not exist yet: a replay landing there would
   * find nothing to revoke, and the token committed a moment later would
   * survive it.
   */
  //
  // Also refuses (returns false, writing nothing) unless the code's owner is
  // still the account `ownerSessionsValidFrom` describes — the same locked
  // re-check as ApiTokenRepository.createForCurrentOwner, for the same race
  // with a password reset or ban landing mid-exchange.
  redeem(
    code: OAuthAuthorizationCode,
    token: ApiToken,
    ownerSessionsValidFrom: Date,
  ): Promise<boolean>;

  /**
   * Drops codes that are past their (60 second) expiry and can never be
   * redeemed again. Housekeeping rather than a security control: an expired
   * code is already refused by isRedeemable, this only stops the table
   * growing without bound.
   */
  deleteExpired(before: Date): Promise<void>;
}
