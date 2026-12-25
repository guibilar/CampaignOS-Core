import crypto from "node:crypto";

import {
  ApiTokenScope,
  ForbiddenError,
  NotFoundError,
  OAuthAuthorizationCode,
  OAuthAuthorizationCodeAlreadyUsedError,
  OAuthAuthorizationCodeRepository,
  OAuthClient,
  OAuthClientId,
  OAuthClientRepository,
  UserId,
  UserRepository,
  ValidationError,
} from "@campaignos/domain";

import { ApiTokenService } from "../../apiToken/application/ApiTokenService";
import {
  hashCredentialToken,
  issueCredentialToken,
} from "../../../shared/credentialToken";

/**
 * Marks an OAuth authorization code, the way sfp_/sfo_ mark API tokens.
 * Part of the plaintext and therefore part of what gets hashed, so a code
 * can never be validated against the token table.
 */
const AUTHORIZATION_CODE_PREFIX = "sfc_";

/** How long an expired code is kept, so a replay of it is still recognised. */
const SPENT_CODE_RETENTION_MS = 30 * 24 * 60 * 60 * 1000;

export interface RegisterClientDto {
  clientName: string;
  redirectUris: string[];
}

export interface ApproveAuthorizationDto {
  clientId: string;
  redirectUri: string;
  codeChallenge: string;
  codeChallengeMethod: string;
  scope: ApiTokenScope;
  campaignIds: string[];
  resource: string;
}

export interface ExchangeCodeDto {
  code: string;
  clientId: string;
  redirectUri: string;
  codeVerifier: string;
}

export interface IssuedToken {
  accessToken: string;
  scope: ApiTokenScope;
}

/**
 * The authorization-server half of OAuth 2.1.
 *
 * Deliberately small, because most of what an authorization server usually
 * carries is already here: the user is authenticated by the existing session
 * (consent happens in `apps/web`, behind the same ProtectedRoute as every
 * other page), and the access token it issues is an ApiToken row, so
 * revocation, scope and the campaign restriction are all the mechanisms that
 * already existed.
 *
 * What is genuinely new is only this: proving that whoever redeems a code is
 * the same party that requested it (PKCE), and refusing to send a code
 * anywhere the client did not register in advance.
 */
export class OAuthService {
  constructor(
    private readonly clients: OAuthClientRepository,
    private readonly codes: OAuthAuthorizationCodeRepository,
    private readonly apiTokens: ApiTokenService,
    private readonly users: UserRepository,
    /**
     * Told, after the write has committed, whose token this service just
     * revoked on its own initiative (a replayed authorization code). The
     * host wires it to publishSessionsRevoked so the holder's live sockets
     * close at once — without it a revoked token's subscriptions stayed open
     * until they next had something to deliver. A port rather than the
     * pub/sub itself so this service stays free of the transport.
     */
    private readonly onTokensRevoked: (userId: string) => void = () => {},
  ) {}

  async registerClient(dto: RegisterClientDto): Promise<OAuthClient> {
    const client = OAuthClient.create({
      clientName: dto.clientName,
      redirectUris: dto.redirectUris,
    });

    await this.clients.create(client);

    return client;
  }

  async getClient(clientId: string): Promise<OAuthClient> {
    let id: OAuthClientId;

    try {
      id = OAuthClientId.fromString(clientId);
    } catch {
      throw new NotFoundError("Unknown client.");
    }

    const client = await this.clients.findById(id);

    if (!client) {
      throw new NotFoundError("Unknown client.");
    }

    return client;
  }

  /**
   * Validates an authorization request without issuing anything.
   *
   * Called by `/oauth/authorize` before the user is ever redirected to a
   * consent screen, so a request that could never succeed fails where the
   * client can see it rather than after the user has approved something.
   */
  async validateAuthorizationRequest(
    clientId: string,
    redirectUri: string,
  ): Promise<OAuthClient> {
    const client = await this.getClient(clientId);

    // Checked before anything is echoed back to that URI. A redirect_uri that
    // was not registered is the one error that must never be reported *by
    // redirecting* — doing so is the open redirect itself.
    if (!client.allowsRedirectUri(redirectUri)) {
      throw new ForbiddenError(
        "That redirect URI is not registered for this client.",
      );
    }

    return client;
  }

  /**
   * Drops codes long past use. Not at expiry: a spent code is what lets a
   * replay be recognised and its token revoked (see exchangeCode), so it is
   * kept well past the minute it could be redeemed in. Best effort — a failed
   * cleanup must not refuse a sign-in.
   */
  private async purgeOldCodes(): Promise<void> {
    try {
      await this.codes.deleteExpired(
        new Date(Date.now() - SPENT_CODE_RETENTION_MS),
      );
    } catch (error) {
      console.error("Failed to purge old OAuth authorization codes", error);
    }
  }

  /**
   * Issues an authorization code, once the user has approved the request.
   *
   * Everything the token will be allowed to do — read or write, and which
   * campaigns — is decided here and carried on the code, so the token
   * endpoint has nothing left to widen.
   */
  async approveAuthorization(
    userId: string,
    dto: ApproveAuthorizationDto,
  ): Promise<{ code: string }> {
    const client = await this.validateAuthorizationRequest(
      dto.clientId,
      dto.redirectUri,
    );

    const { token: code } = issueCredentialToken(AUTHORIZATION_CODE_PREFIX);

    await this.purgeOldCodes();

    await this.codes.create(
      OAuthAuthorizationCode.create({
        clientId: client.Id,
        userId: UserId.fromString(userId),
        codeHash: hashCredentialToken(code),
        redirectUri: dto.redirectUri,
        codeChallenge: dto.codeChallenge,
        codeChallengeMethod: dto.codeChallengeMethod,
        scope: dto.scope,
        campaignIds: dto.campaignIds,
        resource: dto.resource,
      }),
    );

    return { code };
  }

  /**
   * Redeems a code for an access token.
   *
   * Four things have to line up, and each one closes a specific attack:
   *
   * - the code exists and is still redeemable — replay and expiry;
   * - it was issued to *this* client — a malicious client redeeming a code
   *   intercepted from another;
   * - the redirect URI matches the one it was issued against — code
   *   substitution across a client's own registered URIs;
   * - the PKCE verifier hashes to the stored challenge — the whole point:
   *   whoever redeems must be whoever asked.
   *
   * Every failure answers the same way. A token endpoint that distinguished
   * "no such code" from "wrong verifier" would be an oracle for narrowing
   * down a stolen one.
   */
  async exchangeCode(dto: ExchangeCodeDto): Promise<IssuedToken> {
    const invalid = new ValidationError(
      "That authorization code is not valid.",
    );

    const stored = await this.codes.findByCodeHash(
      hashCredentialToken(dto.code),
    );

    if (!stored) {
      throw invalid;
    }

    // A spent code presented again is a replay: the code was meant to be
    // secret and single-use, so whoever holds it now may not be the client
    // it was issued to. RFC 6749 §4.1.2 — deny, and revoke the token the
    // first redemption minted. Checked before anything else (client, PKCE,
    // expiry): an attacker replaying an intercepted code typically cannot
    // satisfy PKCE, and that is exactly the case to react to.
    if (stored.isConsumed()) {
      await this.revokeReplayedToken(stored);
      throw invalid;
    }

    if (!stored.isRedeemable()) {
      throw invalid;
    }

    if (stored.ClientId.toString() !== dto.clientId) {
      throw invalid;
    }

    if (stored.RedirectUri !== dto.redirectUri) {
      throw invalid;
    }

    if (!verifyPkce(dto.codeVerifier, stored.CodeChallenge)) {
      throw invalid;
    }

    // The account as it is now, not as it was at approval. A password reset
    // revokes every token that exists, but a code approved seconds before it
    // would otherwise still be redeemable for its remaining lifetime and
    // mint a fresh token the reset never saw. Same for a ban or deletion.
    const owner = await this.users.findById(stored.UserId);
    if (
      !owner ||
      owner.isBanned() ||
      owner.isDeleted() ||
      stored.CreatedAt.getTime() < owner.SessionsValidFrom.getTime()
    ) {
      throw invalid;
    }

    const client = await this.getClient(stored.ClientId.toString());

    // Audience, noted and deliberately left as is: the code carries the
    // RFC 8707 `resource` it was approved for (the /mcp endpoint), but the
    // minted token does not, so an OAuth token is also accepted on /graphql.
    // mcpHandler.ts explains why that is not a confused-deputy hole while this
    // server is its own only issuer. Binding the audience would need a
    // resource column on ApiToken and a check in context.ts's token branch.
    const { token, apiToken } = this.apiTokens.prepareOAuthToken({
      userId: stored.UserId.toString(),
      clientId: stored.ClientId,
      clientName: client.ClientName,
      scope: stored.Scope,
      campaignIds: [...stored.CampaignIds],
    });

    // The consume (naming the token) and the token insert commit together,
    // conditional on the code still being unconsumed. Two requests racing
    // with the same code both reach here; only one wins, and the loser throws
    // rather than getting a second token. Together, so a replay can never
    // read the code as spent before the token it names exists.
    stored.redeemFor(apiToken.Id);
    let redeemed: boolean;
    try {
      // Against the owner as read above: a reset, ban or deletion landing
      // since then refuses the redemption rather than minting a token that
      // the reset's revocation already ran past.
      redeemed = await this.codes.redeem(
        stored,
        apiToken,
        owner.SessionsValidFrom,
      );
    } catch (error) {
      // Lost the consume race: indistinguishable, to the caller, from any
      // other invalid code. Anything else is a real fault and propagates.
      //
      // It is a replay like the one above, only faster: the winner's token is
      // revoked too. Re-read, because `stored` names the token this request
      // failed to mint rather than the one that was.
      if (error instanceof OAuthAuthorizationCodeAlreadyUsedError) {
        const spent = await this.codes.findByCodeHash(
          hashCredentialToken(dto.code),
        );
        if (spent) {
          await this.revokeReplayedToken(spent);
        }
        throw invalid;
      }
      throw error;
    }
    if (!redeemed) {
      throw invalid;
    }

    return { accessToken: token, scope: stored.Scope };
  }

  /**
   * Revokes the token a spent code was exchanged for. Best effort: the token
   * may already be revoked (idempotent) or gone with its owner's account, and
   * neither may turn the replay's refusal into a different error.
   */
  private async revokeReplayedToken(
    code: OAuthAuthorizationCode,
  ): Promise<void> {
    const tokenId = code.IssuedTokenId;
    if (!tokenId) {
      return;
    }
    const userId = code.UserId.toString();
    try {
      await this.apiTokens.revokeToken(userId, tokenId.toString());
    } catch (error) {
      if (!(error instanceof NotFoundError)) {
        throw error;
      }
    }
    // Every revoke path closes the sockets the credential holds — this one
    // most of all, since a replay means the token may be in an attacker's
    // hands. Published whether this call revoked the token, found it already
    // revoked, or found it gone (NotFound): the receiver re-checks each
    // socket's credential, so a redundant event only costs a query.
    this.onTokensRevoked(userId);
  }
}

/**
 * S256: the challenge is base64url(sha256(verifier)).
 *
 * Compared with timingSafeEqual because this is a secret comparison on a
 * public endpoint; the length guard is there because timingSafeEqual throws
 * on a length mismatch rather than returning false.
 */
export function verifyPkce(verifier: string, challenge: string): boolean {
  if (!verifier || !challenge) {
    return false;
  }

  const computed = crypto
    .createHash("sha256")
    .update(verifier)
    .digest("base64url");

  const a = Buffer.from(computed);
  const b = Buffer.from(challenge);

  return a.length === b.length && crypto.timingSafeEqual(a, b);
}
