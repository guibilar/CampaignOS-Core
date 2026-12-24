import { ValidationError } from "../shared";
import { isExpiredAt } from "../shared/expiry";
import { UserId } from "../user";
import {
  ApiTokenId,
  ApiTokenScope,
  normalizeTokenCampaignIds,
} from "../apiToken";
import { OAuthClientId } from "./OAuthClientId";
import { OAuthAuthorizationCodeId } from "./OAuthAuthorizationCodeId";

/**
 * A single-use authorization code, issued once the user has approved a
 * client's request and redeemed once at the token endpoint.
 *
 * Only the SHA-256 hash is stored, the same idiom as every other credential
 * in this system. The plaintext exists for exactly one redirect.
 *
 * Short-lived on purpose: a code sits in a browser URL, which means it lands
 * in history, in `Referer` on any subsequent navigation, and in whatever
 * logging the client's own stack does. Sixty seconds is the window an honest
 * client needs and roughly the shortest one an attacker can do anything with.
 */
export const AUTHORIZATION_CODE_TTL_MS = 60_000;

export interface CreateOAuthAuthorizationCodeProps {
  clientId: OAuthClientId;
  userId: UserId;
  codeHash: string;
  redirectUri: string;
  /** S256 challenge. Plain is not accepted — see `create` below. */
  codeChallenge: string;
  codeChallengeMethod: string;
  scope: ApiTokenScope;
  campaignIds?: string[];
  /** The resource the token will be bound to (RFC 8707). */
  resource: string;
  now?: Date;
}

export interface RehydrateOAuthAuthorizationCodeProps {
  id: OAuthAuthorizationCodeId;
  clientId: OAuthClientId;
  userId: UserId;
  codeHash: string;
  redirectUri: string;
  codeChallenge: string;
  scope: ApiTokenScope;
  campaignIds: string[];
  resource: string;
  expiresAt: Date;
  consumedAt: Date | null;
  /** Absent on rows redeemed before the column existed. */
  issuedTokenId?: ApiTokenId | null;
  createdAt: Date;
}

export class OAuthAuthorizationCode {
  private constructor(
    private readonly idValue: OAuthAuthorizationCodeId,
    private readonly clientIdValue: OAuthClientId,
    private readonly userIdValue: UserId,
    private readonly codeHashValue: string,
    private readonly redirectUriValue: string,
    private readonly codeChallengeValue: string,
    private readonly scopeValue: ApiTokenScope,
    private readonly campaignIdsValue: string[],
    private readonly resourceValue: string,
    private readonly expiresAtValue: Date,
    private consumedAtValue: Date | null,
    private readonly createdAtValue: Date,
    private issuedTokenIdValue: ApiTokenId | null = null,
  ) {}

  static create(
    props: CreateOAuthAuthorizationCodeProps,
  ): OAuthAuthorizationCode {
    // PKCE is mandatory in OAuth 2.1, and S256 is the only method accepted
    // here. "plain" puts the verifier itself in the authorization request,
    // which defeats the point: anyone who can read the request can redeem the
    // code. Refusing it in the aggregate means no call site can be talked
    // into allowing it.
    if (props.codeChallengeMethod !== "S256") {
      throw new ValidationError(
        "Only the S256 PKCE code challenge method is supported.",
      );
    }

    if (!props.codeChallenge.trim()) {
      throw new ValidationError("A PKCE code challenge is required.");
    }

    // The token this code redeems for will be held to these rules, and the
    // code is consumed before that token is minted — so a list it would
    // reject has to be refused here, at consent, where the user sees why,
    // rather than burning the code into a generic invalid_grant.
    const campaignIds = normalizeTokenCampaignIds(props.campaignIds);

    const now = props.now ?? new Date();

    return new OAuthAuthorizationCode(
      OAuthAuthorizationCodeId.create(),
      props.clientId,
      props.userId,
      props.codeHash,
      props.redirectUri,
      props.codeChallenge,
      props.scope,
      campaignIds,
      props.resource,
      new Date(now.getTime() + AUTHORIZATION_CODE_TTL_MS),
      null,
      now,
    );
  }

  static rehydrate(
    props: RehydrateOAuthAuthorizationCodeProps,
  ): OAuthAuthorizationCode {
    return new OAuthAuthorizationCode(
      props.id,
      props.clientId,
      props.userId,
      props.codeHash,
      props.redirectUri,
      props.codeChallenge,
      props.scope,
      props.campaignIds,
      props.resource,
      props.expiresAt,
      props.consumedAt,
      props.createdAt,
      props.issuedTokenId ?? null,
    );
  }

  get Id(): OAuthAuthorizationCodeId {
    return this.idValue;
  }

  get ClientId(): OAuthClientId {
    return this.clientIdValue;
  }

  get UserId(): UserId {
    return this.userIdValue;
  }

  get CodeHash(): string {
    return this.codeHashValue;
  }

  get RedirectUri(): string {
    return this.redirectUriValue;
  }

  get CodeChallenge(): string {
    return this.codeChallengeValue;
  }

  get Scope(): ApiTokenScope {
    return this.scopeValue;
  }

  get CampaignIds(): readonly string[] {
    return this.campaignIdsValue;
  }

  get Resource(): string {
    return this.resourceValue;
  }

  get ExpiresAt(): Date {
    return this.expiresAtValue;
  }

  get ConsumedAt(): Date | null {
    return this.consumedAtValue;
  }

  get CreatedAt(): Date {
    return this.createdAtValue;
  }

  /** The token this code was redeemed for; null until it is. */
  get IssuedTokenId(): ApiTokenId | null {
    return this.issuedTokenIdValue;
  }

  isConsumed(): boolean {
    return this.consumedAtValue !== null;
  }

  isExpired(now: Date = new Date()): boolean {
    return isExpiredAt(this.expiresAtValue, now);
  }

  isRedeemable(now: Date = new Date()): boolean {
    return !this.isConsumed() && !this.isExpired(now);
  }

  /**
   * Marks the code spent. Not idempotent, unlike revoke() on an API token:
   * a second redemption of the same code is the signature of a stolen code
   * being replayed, and the caller needs to be able to tell that apart from a
   * first use. The service turns a false here into a refusal.
   */
  consume(now: Date = new Date()): boolean {
    if (this.consumedAtValue !== null) {
      return false;
    }

    this.consumedAtValue = now;

    return true;
  }

  /**
   * consume(), recording which token the code was exchanged for. A later
   * replay of this code reads the id back to revoke that token
   * (RFC 6749 §4.1.2): whoever is replaying a spent code holds one that was
   * supposed to be secret and single-use, so the access it bought is no
   * longer trustworthy either.
   */
  redeemFor(tokenId: ApiTokenId, now: Date = new Date()): boolean {
    if (!this.consume(now)) {
      return false;
    }
    this.issuedTokenIdValue = tokenId;
    return true;
  }
}
