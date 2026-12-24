import { Id, ValidationError } from "../shared";
import { isExpiredAt } from "../shared/expiry";
import { UserId } from "../user";
import { OAuthClientId } from "../oauth/OAuthClientId";
import { ApiTokenId } from "./ApiTokenId";
import { ApiTokenScope } from "./ApiTokenScope";

/**
 * A long-lived credential a user mints for themselves, so a non-browser
 * client (an MCP server, a script) can act on their behalf without holding
 * their password.
 *
 * Only the SHA-256 hash of the token is ever stored — same idiom as
 * AdminInvite, CampaignInvite and PasswordResetToken. The plaintext exists
 * for exactly one response and is unrecoverable afterwards.
 *
 * Unlike a JWT session, revocation here is a stored fact (revokedAt) rather
 * than a comparison against User.sessionsValidFrom: a token is meant to
 * outlive password changes, and killing one must not require killing every
 * other credential the account holds.
 */
export const MAX_NAME_LENGTH = 100;

/**
 * Most campaigns one token may be restricted to. The list is loaded and
 * scanned on every request the token makes, and nothing bounded it.
 */
export const MAX_TOKEN_CAMPAIGNS = 50;

/**
 * Dedupes and validates a token's campaign restriction: at most
 * MAX_TOKEN_CAMPAIGNS ids, each passing the shared id rules. Exported so a
 * flow that decides the restriction before the token exists — OAuth consent,
 * which carries it on the authorization code — can refuse a list the token
 * would later reject, rather than finding out only after the code is spent.
 */
export function normalizeTokenCampaignIds(
  campaignIds: readonly string[] | undefined,
): string[] {
  const deduped = [...new Set(campaignIds ?? [])];

  if (deduped.length > MAX_TOKEN_CAMPAIGNS) {
    throw new ValidationError(
      `A token can be restricted to at most ${MAX_TOKEN_CAMPAIGNS} campaigns.`,
    );
  }

  for (const campaignId of deduped) {
    // Validation only — the shared id rules (non-blank, bounded, no NUL).
    Id.fromString(campaignId);
  }

  return deduped;
}

export interface CreateApiTokenProps {
  userId: UserId;
  name: string;
  tokenHash: string;
  scope: ApiTokenScope;
  campaignIds?: string[];
  expiresAt?: Date | null;
  /**
   * Set when the OAuth flow issued this token rather than its owner minting
   * it in account settings. Null for a personal access token.
   */
  clientId?: OAuthClientId | null;
}

export interface RehydrateApiTokenProps {
  id: ApiTokenId;
  userId: UserId;
  name: string;
  tokenHash: string;
  scope: ApiTokenScope;
  campaignIds: string[];
  expiresAt: Date | null;
  lastUsedAt: Date | null;
  revokedAt: Date | null;
  clientId: OAuthClientId | null;
  createdAt: Date;
  updatedAt: Date;
}

export class ApiToken {
  private constructor(
    private readonly idValue: ApiTokenId,
    private readonly userIdValue: UserId,
    private nameValue: string,
    private readonly tokenHashValue: string,
    private readonly scopeValue: ApiTokenScope,
    private readonly campaignIdsValue: string[],
    private readonly expiresAtValue: Date | null,
    private lastUsedAtValue: Date | null,
    private revokedAtValue: Date | null,
    private readonly clientIdValue: OAuthClientId | null,
    private readonly createdAtValue: Date,
    private updatedAtValue: Date,
  ) {}

  static create(props: CreateApiTokenProps): ApiToken {
    const name = props.name.trim();

    if (!name) {
      throw new ValidationError("Token name is required.");
    }

    if (name.length > MAX_NAME_LENGTH) {
      throw new ValidationError(
        `Token name must be ${MAX_NAME_LENGTH} characters or fewer.`,
      );
    }

    const expiresAt = props.expiresAt ?? null;

    if (expiresAt && isExpiredAt(expiresAt, new Date())) {
      throw new ValidationError("Token expiry must be in the future.");
    }

    const campaignIds = normalizeTokenCampaignIds(props.campaignIds);

    return new ApiToken(
      ApiTokenId.create(),
      props.userId,
      name,
      props.tokenHash,
      props.scope,
      // Deduped and copied: the caller's array must not stay aliased into the
      // aggregate, and a repeated id would only ever be noise in the check
      // allowsCampaign does.
      campaignIds,
      expiresAt,
      null,
      null,
      props.clientId ?? null,
      new Date(),
      new Date(),
    );
  }

  static rehydrate(props: RehydrateApiTokenProps): ApiToken {
    return new ApiToken(
      props.id,
      props.userId,
      props.name,
      props.tokenHash,
      props.scope,
      props.campaignIds,
      props.expiresAt,
      props.lastUsedAt,
      props.revokedAt,
      props.clientId,
      props.createdAt,
      props.updatedAt,
    );
  }

  get Id(): ApiTokenId {
    return this.idValue;
  }

  get UserId(): UserId {
    return this.userIdValue;
  }

  get Name(): string {
    return this.nameValue;
  }

  get TokenHash(): string {
    return this.tokenHashValue;
  }

  get Scope(): ApiTokenScope {
    return this.scopeValue;
  }

  /** Empty means unrestricted — every campaign the owner is a member of. */
  get CampaignIds(): readonly string[] {
    return this.campaignIdsValue;
  }

  get ExpiresAt(): Date | null {
    return this.expiresAtValue;
  }

  get LastUsedAt(): Date | null {
    return this.lastUsedAtValue;
  }

  get RevokedAt(): Date | null {
    return this.revokedAtValue;
  }

  /**
   * The OAuth client this token was issued to, or null when its owner minted
   * it themselves.
   *
   * One table for both is deliberate: revocation stays a single concept, the
   * account page lists a user's credentials in one place whatever produced
   * them, and neither scope choke point needs a second case.
   */
  get ClientId(): OAuthClientId | null {
    return this.clientIdValue;
  }

  get CreatedAt(): Date {
    return this.createdAtValue;
  }

  get UpdatedAt(): Date {
    return this.updatedAtValue;
  }

  isRevoked(): boolean {
    return this.revokedAtValue !== null;
  }

  /** A null expiry means the token never expires on its own. */
  isExpired(now: Date = new Date()): boolean {
    return (
      this.expiresAtValue !== null && isExpiredAt(this.expiresAtValue, now)
    );
  }

  /**
   * Whether this token may still authenticate a request. Checked on every
   * request that presents one — the credential's own half of the answer,
   * with the account's half (banned, deleted) decided separately against the
   * user row.
   */
  isUsable(now: Date = new Date()): boolean {
    return !this.isRevoked() && !this.isExpired(now);
  }

  allowsMutations(): boolean {
    return this.scopeValue === ApiTokenScope.READ_WRITE;
  }

  /**
   * Whether this token may touch a given campaign. An unrestricted token
   * (no campaignIds) defers entirely to the owner's membership; a restricted
   * one narrows that further and can never widen it.
   */
  allowsCampaign(campaignId: string): boolean {
    return (
      this.campaignIdsValue.length === 0 ||
      this.campaignIdsValue.includes(campaignId)
    );
  }

  /**
   * Idempotent on purpose: revoking an already-revoked token is what a
   * double-click on "Revoke" looks like, and it is not an error worth
   * surfacing — the token is gone either way. Keeps the original revokedAt
   * so the audit trail records when it actually happened.
   */
  revoke(): void {
    if (this.isRevoked()) {
      return;
    }

    this.revokedAtValue = new Date();
    this.updatedAtValue = new Date();
  }

  markUsed(now: Date = new Date()): void {
    this.lastUsedAtValue = now;
    this.updatedAtValue = now;
  }
}
