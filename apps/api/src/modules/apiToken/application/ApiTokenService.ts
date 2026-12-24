import {
  ApiToken,
  ApiTokenId,
  ApiTokenListing,
  ApiTokenRepository,
  OAuthClientId,
  ApiTokenScope,
  AuthenticationError,
  NotFoundError,
  UserId,
  ValidationError,
} from "@campaignos/domain";
import {
  hashCredentialToken,
  issueCredentialToken,
} from "../../../shared/credentialToken";

/**
 * Marks a string as one of ours before a single byte of it is hashed or
 * compared. Cheap, but it is also what lets context.ts decide which
 * credential branch a bearer value belongs to without trial-verifying it
 * against both, and it makes a leaked token recognizable in a log or to a
 * secret scanner.
 */
export const API_TOKEN_PREFIX = "sfp_";

/**
 * The prefix on an access token the OAuth flow issued, as opposed to one its
 * owner minted in account settings.
 *
 * Two prefixes rather than one because a leaked credential should say what it
 * is at a glance, in a log or a secret scanner. They are the same kind of row
 * and travel the same code path from here on — the guards deliberately do not
 * distinguish them, since an OAuth token and a PAT grant exactly the same
 * thing to their bearer.
 */
export const OAUTH_TOKEN_PREFIX = "sfo_";

export interface CreateApiTokenDto {
  name: string;
  scope: ApiTokenScope;
  campaignIds?: string[];
  expiresAt?: Date | null;
}

export interface CreatedApiToken {
  apiToken: ApiToken;
  /** Plaintext. Returned exactly once, at creation, and never recoverable. */
  token: string;
}

/**
 * How many live tokens the account page is handed in one read. Far above
 * what anyone keeps on purpose; past it the list says it is partial.
 */
export const MAX_LISTED_API_TOKENS = 500;

export function isApiTokenValue(value: string): boolean {
  return (
    value.startsWith(API_TOKEN_PREFIX) || value.startsWith(OAUTH_TOKEN_PREFIX)
  );
}

export class ApiTokenService {
  constructor(private readonly repository: ApiTokenRepository) {}

  /**
   * `ownerSessionsValidFrom` is the owner's sessionsValidFrom as the caller
   * authenticated against it. When given, the insert is refused unless the
   * account still matches (see ApiTokenRepository.createForCurrentOwner): a
   * password reset or ban landing mid-mint must not leave a token behind
   * that its revocation already ran past.
   */
  async createToken(
    userId: string,
    dto: CreateApiTokenDto,
    ownerSessionsValidFrom?: Date,
  ): Promise<CreatedApiToken> {
    const { token, tokenHash } = issueCredentialToken(API_TOKEN_PREFIX);

    const apiToken = ApiToken.create({
      userId: UserId.fromString(userId),
      name: dto.name,
      tokenHash,
      scope: dto.scope,
      campaignIds: dto.campaignIds,
      expiresAt: dto.expiresAt ?? null,
    });

    if (ownerSessionsValidFrom === undefined) {
      await this.repository.create(apiToken);
    } else if (
      !(await this.repository.createForCurrentOwner(
        apiToken,
        ownerSessionsValidFrom,
      ))
    ) {
      throw new AuthenticationError(
        "Your account's sessions changed while the token was being created. Sign in again and retry.",
      );
    }

    return { apiToken, token };
  }

  /**
   * The owner's live tokens. Bounded, but never silently: `truncated` says
   * when more exist, and revokeAllMyTokens / revokeMyTokensForClient reach
   * every row whatever the limit.
   */
  async listMyTokens(
    userId: string,
    now: Date = new Date(),
  ): Promise<ApiTokenListing> {
    return this.repository.listLiveByUser(
      UserId.fromString(userId),
      now,
      MAX_LISTED_API_TOKENS,
    );
  }

  /**
   * Revokes every live token one OAuth client holds for this user — every
   * install of it at once. Unknown or foreign client ids revoke nothing (the
   * write is scoped to the caller's own rows), which is also why it reports
   * a count rather than NotFound: zero tells the caller nothing about
   * whether the client exists.
   */
  async revokeMyTokensForClient(
    userId: string,
    clientId: string,
  ): Promise<number> {
    let parsed: OAuthClientId;
    try {
      parsed = OAuthClientId.fromString(clientId);
    } catch {
      return 0;
    }
    return this.repository.revokeAllForClient(
      UserId.fromString(userId),
      parsed,
      new Date(),
    );
  }

  /** Revokes every live token the user holds, PATs and OAuth grants alike. */
  async revokeAllMyTokens(userId: string): Promise<number> {
    return this.repository.revokeAllForUser(
      UserId.fromString(userId),
      new Date(),
    );
  }

  /**
   * NotFoundError rather than ForbiddenError for a token belonging to
   * somebody else: a caller who cannot act on it has no business learning
   * that the id exists. Revoking an already-revoked token succeeds — the
   * aggregate treats that as idempotent.
   */
  async revokeToken(userId: string, tokenId: string): Promise<void> {
    const token = await this.repository.findById(
      ApiTokenId.fromString(tokenId),
    );

    if (!token || token.UserId.toString() !== userId) {
      throw new NotFoundError("API token not found.");
    }

    token.revoke();

    await this.repository.update(token);
  }

  /**
   * The authentication path. Answers only the credential's half of "may this
   * request proceed" — whether the token itself is real, unrevoked and
   * unexpired. Whether the *account* behind it is still usable (banned,
   * deleted) is decided separately against the user row, by the same helper
   * the JWT path uses. Both halves are required; neither is sufficient.
   */
  async verifyToken(plaintext: string): Promise<ApiToken | null> {
    if (!isApiTokenValue(plaintext)) {
      return null;
    }

    const token = await this.repository.findByTokenHash(
      hashCredentialToken(plaintext),
    );

    if (!token || !token.isUsable()) {
      return null;
    }

    return token;
  }

  /**
   * Re-reads a token by id and answers whether it is still usable.
   *
   * Exists for long-lived connections. A subscription's context is built once
   * and then lives for the whole SSE stream, so the usability decided at
   * connect time is a snapshot — without re-reading, revoking a token would
   * not stop the stream it is already feeding.
   */
  async findUsableById(tokenId: string): Promise<ApiToken | null> {
    const token = await this.repository.findById(
      ApiTokenId.fromString(tokenId),
    );

    return token?.isUsable() ? token : null;
  }

  /**
   * Fire-and-forget: a lastUsedAt write is bookkeeping for the token's owner,
   * not part of the authorization decision, so it must never be able to fail
   * the request it decorates. Errors are swallowed deliberately.
   */
  recordUsage(token: ApiToken): void {
    void this.repository
      .touchLastUsedAt(token.Id, new Date())
      .catch(() => undefined);
  }

  static parseExpiry(value: string | null | undefined): Date | null {
    if (value === null || value === undefined || value === "") {
      return null;
    }

    const parsed = new Date(value);

    if (Number.isNaN(parsed.getTime())) {
      throw new ValidationError("Token expiry is not a valid date.");
    }

    return parsed;
  }

  /**
   * Mints an access token for a client the user just approved through the
   * OAuth flow.
   *
   * Separate entry point from createToken because the two have different
   * inputs (a client rather than a user-chosen name) and different callers,
   * but they produce the same row: revocation, expiry, scope and the campaign
   * restriction all behave identically from here on, and the account page
   * lists both.
   */
  prepareOAuthToken(props: {
    userId: string;
    clientId: OAuthClientId;
    clientName: string;
    scope: ApiTokenScope;
    campaignIds: string[];
  }): { token: string; apiToken: ApiToken } {
    const { token, tokenHash } = issueCredentialToken(OAUTH_TOKEN_PREFIX);

    const apiToken = ApiToken.create({
      userId: UserId.fromString(props.userId),
      name: props.clientName,
      tokenHash,
      scope: props.scope,
      campaignIds: props.campaignIds,
      // No expiry, and no refresh token to renew one. An OAuth access token
      // here is exactly a PAT with a client attached: the user revokes it
      // from the same list, which is the control that actually matters. A
      // short expiry without refresh would only mean re-consenting weekly.
      expiresAt: null,
      clientId: props.clientId,
    });

    return { apiToken, token };
  }

  /** prepareOAuthToken, persisted. */
  async issueOAuthToken(
    props: Parameters<ApiTokenService["prepareOAuthToken"]>[0],
  ): Promise<{ token: string; apiToken: ApiToken }> {
    const issued = this.prepareOAuthToken(props);
    await this.repository.create(issued.apiToken);
    return issued;
  }

  /**
   * Hashes the token including its prefix, so what is presented at the
   * Authorization header is byte-for-byte what gets hashed. Stripping the
   * prefix first would work equally well but adds a step where the two sides
   * can drift apart.
   */
}
