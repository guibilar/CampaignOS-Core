import crypto from "node:crypto";
import { beforeEach, describe, expect, it, vi } from "vitest";

import {
  ApiToken,
  ApiTokenId,
  ApiTokenListing,
  ApiTokenRepository,
  ApiTokenScope,
  ForbiddenError,
  MAX_TOKEN_CAMPAIGNS,
  NotFoundError,
  OAuthAuthorizationCode,
  OAuthAuthorizationCodeAlreadyUsedError,
  OAuthAuthorizationCodeRepository,
  OAuthClient,
  OAuthClientId,
  OAuthClientRepository,
  User,
  UserId,
  UserRepository,
  ValidationError,
} from "@campaignos/domain";

import { ApiTokenService } from "../../apiToken/application/ApiTokenService";
import { OAuthService, verifyPkce } from "./OAuthService";

class InMemoryClients implements OAuthClientRepository {
  readonly rows: OAuthClient[] = [];

  async findById(id: OAuthClientId): Promise<OAuthClient | null> {
    return this.rows.find((row) => row.Id.toString() === id.toString()) ?? null;
  }

  async create(client: OAuthClient): Promise<void> {
    this.rows.push(client);
  }
}

class InMemoryCodes implements OAuthAuthorizationCodeRepository {
  readonly rows: OAuthAuthorizationCode[] = [];

  async findByCodeHash(
    codeHash: string,
  ): Promise<OAuthAuthorizationCode | null> {
    return this.rows.find((row) => row.CodeHash === codeHash) ?? null;
  }

  async create(code: OAuthAuthorizationCode): Promise<void> {
    this.rows.push(code);
  }

  /**
   * Mirrors the Prisma implementation's conditional write: the update only
   * lands if the row is still unconsumed. Without that here, a test could pass
   * against a repository that quietly allows double redemption.
   */
  async update(code: OAuthAuthorizationCode): Promise<void> {
    const index = this.rows.findIndex(
      (row) => row.Id.toString() === code.Id.toString(),
    );

    if (index === -1 || this.rows[index] !== code) {
      throw new OAuthAuthorizationCodeAlreadyUsedError();
    }
  }

  /** Where redeem() inserts the token, as the real one does in-transaction. */
  tokens: ApiToken[] = [];

  /** Set to make the next redeem() find the owner changed. */
  ownerChanged = false;

  async redeem(
    code: OAuthAuthorizationCode,
    token: ApiToken,
  ): Promise<boolean> {
    if (this.ownerChanged) {
      return false;
    }
    await this.update(code);
    this.tokens.push(token);
    return true;
  }

  purgedBefore: Date[] = [];

  async deleteExpired(before: Date): Promise<void> {
    this.purgedBefore.push(before);
    if (this.purgeFails) {
      throw new Error("connection refused");
    }
  }

  purgeFails = false;
}

class InMemoryApiTokens implements ApiTokenRepository {
  readonly rows: ApiToken[] = [];

  async findById(id: ApiTokenId): Promise<ApiToken | null> {
    return this.rows.find((row) => row.Id.toString() === id.toString()) ?? null;
  }

  async findByTokenHash(tokenHash: string): Promise<ApiToken | null> {
    return this.rows.find((row) => row.TokenHash === tokenHash) ?? null;
  }

  async listLiveByUser(): Promise<ApiTokenListing> {
    return { tokens: this.rows, truncated: false };
  }

  async revokeAllForUser(): Promise<number> {
    return 0;
  }

  async revokeAllForClient(): Promise<number> {
    return 0;
  }

  async create(token: ApiToken): Promise<void> {
    this.rows.push(token);
  }

  async createForCurrentOwner(token: ApiToken): Promise<boolean> {
    this.rows.push(token);
    return true;
  }

  async update(): Promise<void> {}

  async touchLastUsedAt(): Promise<void> {}
}

const REDIRECT = "https://client.example/callback";
const VERIFIER = "a-verifier-of-sufficient-length-1234567890";
const CHALLENGE = crypto
  .createHash("sha256")
  .update(VERIFIER)
  .digest("base64url");

let clients: InMemoryClients;
let codes: InMemoryCodes;
let apiTokens: InMemoryApiTokens;
let service: OAuthService;
let onTokensRevoked: ReturnType<typeof vi.fn>;
let userId: string;
let owner: User;

beforeEach(() => {
  clients = new InMemoryClients();
  codes = new InMemoryCodes();
  apiTokens = new InMemoryApiTokens();
  codes.tokens = apiTokens.rows;
  owner = User.create({
    email: "owner@example.com",
    password: "hashed-password-placeholder",
  });
  userId = owner.Id.toString();
  const users = {
    findById: async (id: UserId) =>
      id.toString() === owner.Id.toString() ? owner : null,
  } as unknown as UserRepository;
  onTokensRevoked = vi.fn();
  service = new OAuthService(
    clients,
    codes,
    new ApiTokenService(apiTokens),
    users,
    onTokensRevoked,
  );
});

async function registered(redirectUris: string[] = [REDIRECT]) {
  return service.registerClient({
    clientName: "Test client",
    redirectUris,
  });
}

async function approvedCode(
  overrides: { scope?: ApiTokenScope; campaignIds?: string[] } = {},
) {
  const client = await registered();
  const { code } = await service.approveAuthorization(userId, {
    clientId: client.Id.toString(),
    redirectUri: REDIRECT,
    codeChallenge: CHALLENGE,
    codeChallengeMethod: "S256",
    scope: overrides.scope ?? ApiTokenScope.READ_ONLY,
    campaignIds: overrides.campaignIds ?? [],
    resource: "https://campaignos.example/mcp",
  });

  return { client, code };
}

describe("verifyPkce", () => {
  it("accepts the verifier the challenge was derived from", () => {
    expect(verifyPkce(VERIFIER, CHALLENGE)).toBe(true);
  });

  it("rejects any other verifier", () => {
    expect(verifyPkce("something-else", CHALLENGE)).toBe(false);
  });

  it("rejects empty inputs rather than treating them as a match", () => {
    // A comparison that returned true for two empty strings would make PKCE
    // optional for anyone who simply omitted both halves.
    expect(verifyPkce("", "")).toBe(false);
    expect(verifyPkce(VERIFIER, "")).toBe(false);
    expect(verifyPkce("", CHALLENGE)).toBe(false);
  });

  it("rejects a challenge of a different length without throwing", () => {
    // timingSafeEqual throws on a length mismatch, so the guard in front of it
    // is load-bearing: without it this is a crash rather than a refusal.
    expect(() => verifyPkce(VERIFIER, "short")).not.toThrow();
    expect(verifyPkce(VERIFIER, "short")).toBe(false);
  });
});

describe("client registration", () => {
  it("stores a client and gives it back by id", async () => {
    const client = await registered();

    expect(await service.getClient(client.Id.toString())).toBe(client);
  });

  it("reports an unknown client as not found, including a malformed id", async () => {
    await expect(service.getClient(UserId.create().toString())).rejects.toThrow(
      NotFoundError,
    );
    // A caller-supplied id that is not even an id must not surface as a 500.
    await expect(service.getClient("not-an-id")).rejects.toThrow(NotFoundError);
  });
});

describe("validating an authorization request", () => {
  it("accepts a redirect URI the client registered", async () => {
    const client = await registered();

    await expect(
      service.validateAuthorizationRequest(client.Id.toString(), REDIRECT),
    ).resolves.toBe(client);
  });

  it("refuses one it did not", async () => {
    // The check that keeps this from being an open redirect. The endpoint
    // relies on it running *before* anything is echoed back to that URI.
    const client = await registered();

    await expect(
      service.validateAuthorizationRequest(
        client.Id.toString(),
        "https://attacker.example/cb",
      ),
    ).rejects.toThrow(ForbiddenError);
  });

  it("refuses a near-miss on a registered URI", async () => {
    const client = await registered();

    await expect(
      service.validateAuthorizationRequest(
        client.Id.toString(),
        `${REDIRECT}.attacker.example`,
      ),
    ).rejects.toThrow(ForbiddenError);
  });
});

describe("approving an authorization", () => {
  it("issues a code bound to the approver, client and redirect", async () => {
    const { client, code } = await approvedCode();
    const stored = codes.rows[0];

    expect(code.startsWith("sfc_")).toBe(true);
    expect(stored.ClientId.toString()).toBe(client.Id.toString());
    expect(stored.UserId.toString()).toBe(userId);
    expect(stored.RedirectUri).toBe(REDIRECT);
  });

  it("stores only the hash of the code, never the code", async () => {
    const { code } = await approvedCode();
    const stored = codes.rows[0];

    expect(stored.CodeHash).not.toBe(code);
    expect(stored.CodeHash).toBe(
      crypto.createHash("sha256").update(code).digest("hex"),
    );
  });

  it("refuses to approve against an unregistered redirect URI", async () => {
    // Re-validated here and not merely at /oauth/authorize, because the
    // consent parameters travel through the browser and a forged link reaches
    // this call directly.
    const client = await registered();

    await expect(
      service.approveAuthorization(userId, {
        clientId: client.Id.toString(),
        redirectUri: "https://attacker.example/cb",
        codeChallenge: CHALLENGE,
        codeChallengeMethod: "S256",
        scope: ApiTokenScope.READ_WRITE,
        campaignIds: [],
        resource: "https://campaignos.example/mcp",
      }),
    ).rejects.toThrow(ForbiddenError);
  });

  it("refuses a plain PKCE challenge", async () => {
    const client = await registered();

    await expect(
      service.approveAuthorization(userId, {
        clientId: client.Id.toString(),
        redirectUri: REDIRECT,
        codeChallenge: CHALLENGE,
        codeChallengeMethod: "plain",
        scope: ApiTokenScope.READ_ONLY,
        campaignIds: [],
        resource: "https://campaignos.example/mcp",
      }),
    ).rejects.toThrow(ValidationError);
  });

  // The token is minted only after the code is consumed, so a campaign list
  // ApiToken would refuse has to be refused here — at consent, visibly —
  // rather than burning the code into a generic invalid_grant.
  it("refuses more campaigns than a token may be restricted to, issuing no code", async () => {
    const client = await registered();
    const campaignIds = Array.from(
      { length: MAX_TOKEN_CAMPAIGNS + 1 },
      (_, i) => `campaign-${i}`,
    );

    await expect(
      service.approveAuthorization(userId, {
        clientId: client.Id.toString(),
        redirectUri: REDIRECT,
        codeChallenge: CHALLENGE,
        codeChallengeMethod: "S256",
        scope: ApiTokenScope.READ_ONLY,
        campaignIds,
        resource: "https://campaignos.example/mcp",
      }),
    ).rejects.toThrow(/at most 50 campaigns/);
    expect(codes.rows).toHaveLength(0);
  });

  it("refuses a malformed campaign id, issuing no code", async () => {
    const client = await registered();

    await expect(
      service.approveAuthorization(userId, {
        clientId: client.Id.toString(),
        redirectUri: REDIRECT,
        codeChallenge: CHALLENGE,
        codeChallengeMethod: "S256",
        scope: ApiTokenScope.READ_ONLY,
        campaignIds: ["  "],
        resource: "https://campaignos.example/mcp",
      }),
    ).rejects.toThrow(ValidationError);
    expect(codes.rows).toHaveLength(0);
  });

  it("redeems a code carrying the maximum campaign list", async () => {
    const campaignIds = Array.from(
      { length: MAX_TOKEN_CAMPAIGNS },
      (_, i) => `campaign-${i}`,
    );
    const { client, code } = await approvedCode({ campaignIds });

    await service.exchangeCode({
      code,
      clientId: client.Id.toString(),
      redirectUri: REDIRECT,
      codeVerifier: VERIFIER,
    });

    expect(apiTokens.rows[0]!.CampaignIds).toHaveLength(MAX_TOKEN_CAMPAIGNS);
  });
});

describe("purging old codes", () => {
  // Kept well past expiry: a spent code is how a replay is recognised.
  it("drops only codes that expired weeks ago, when a new one is issued", async () => {
    await approvedCode({});

    const day = 24 * 60 * 60 * 1000;
    expect(codes.purgedBefore).toHaveLength(1);
    expect(Date.now() - codes.purgedBefore[0]!.getTime()).toBeGreaterThan(
      7 * day,
    );
  });

  it("still issues the code when the cleanup fails", async () => {
    codes.purgeFails = true;
    const logged = vi.spyOn(console, "error").mockImplementation(() => {});

    await expect(approvedCode({})).resolves.toBeDefined();
    expect(codes.rows).toHaveLength(1);
    logged.mockRestore();
  });
});

describe("exchanging a code", () => {
  it("issues an access token carrying what was approved", async () => {
    const { client, code } = await approvedCode({
      scope: ApiTokenScope.READ_WRITE,
      campaignIds: ["c1"],
    });

    const issued = await service.exchangeCode({
      code,
      clientId: client.Id.toString(),
      redirectUri: REDIRECT,
      codeVerifier: VERIFIER,
    });

    expect(issued.accessToken.startsWith("sfo_")).toBe(true);
    expect(issued.scope).toBe(ApiTokenScope.READ_WRITE);

    const token = apiTokens.rows[0];

    // The whole point of reusing ApiToken: the scope and campaign restriction
    // the user approved are now enforced by the guards that already existed.
    expect(token.Scope).toBe(ApiTokenScope.READ_WRITE);
    expect(token.CampaignIds).toEqual(["c1"]);
    expect(token.ClientId?.toString()).toBe(client.Id.toString());
    expect(token.UserId.toString()).toBe(userId);
    // Named after the client so its owner can recognise it in their token list.
    expect(token.Name).toBe(client.ClientName);
  });

  // A password reset revokes the tokens that exist; a code approved just
  // before it must not mint a new one afterwards.
  it("refuses a code approved before the owner's sessions were revoked", async () => {
    const { client, code } = await approvedCode();
    // changePassword stamps sessionsValidFrom with "now"; let the clock move
    // past the code's createdAt first, as a real reset would.
    const approvedAt = Date.now();
    while (Date.now() <= approvedAt) {
      await new Promise((resolve) => setTimeout(resolve, 1));
    }
    owner.changePassword("a-new-hash-for-the-reset-xxxxxxxxx");

    await expect(
      service.exchangeCode({
        code,
        clientId: client.Id.toString(),
        redirectUri: REDIRECT,
        codeVerifier: VERIFIER,
      }),
    ).rejects.toThrow("That authorization code is not valid.");
    expect(apiTokens.rows).toHaveLength(0);
  });

  it("refuses a code whose owner has since been banned", async () => {
    const { client, code } = await approvedCode();
    owner.ban();

    await expect(
      service.exchangeCode({
        code,
        clientId: client.Id.toString(),
        redirectUri: REDIRECT,
        codeVerifier: VERIFIER,
      }),
    ).rejects.toThrow("That authorization code is not valid.");
    expect(apiTokens.rows).toHaveLength(0);
  });

  it("refuses a wrong PKCE verifier", async () => {
    const { client, code } = await approvedCode();

    await expect(
      service.exchangeCode({
        code,
        clientId: client.Id.toString(),
        redirectUri: REDIRECT,
        codeVerifier: "not-the-verifier",
      }),
    ).rejects.toThrow(ValidationError);

    expect(apiTokens.rows).toHaveLength(0);
  });

  it("refuses a different client redeeming the code", async () => {
    // A code intercepted from another client must be useless to this one.
    const { code } = await approvedCode();
    const other = await registered();

    await expect(
      service.exchangeCode({
        code,
        clientId: other.Id.toString(),
        redirectUri: REDIRECT,
        codeVerifier: VERIFIER,
      }),
    ).rejects.toThrow(ValidationError);
  });

  it("refuses a redirect URI other than the one it was issued against", async () => {
    const client = await registered([REDIRECT, "https://client.example/other"]);
    const { code } = await service.approveAuthorization(userId, {
      clientId: client.Id.toString(),
      redirectUri: REDIRECT,
      codeChallenge: CHALLENGE,
      codeChallengeMethod: "S256",
      scope: ApiTokenScope.READ_ONLY,
      campaignIds: [],
      resource: "https://campaignos.example/mcp",
    });

    // Both URIs are registered to this client, so the client check passes and
    // only the per-code binding stops the substitution.
    await expect(
      service.exchangeCode({
        code,
        clientId: client.Id.toString(),
        redirectUri: "https://client.example/other",
        codeVerifier: VERIFIER,
      }),
    ).rejects.toThrow(ValidationError);
  });

  it("refuses a code that does not exist", async () => {
    const client = await registered();

    await expect(
      service.exchangeCode({
        code: "sfc_nothing",
        clientId: client.Id.toString(),
        redirectUri: REDIRECT,
        codeVerifier: VERIFIER,
      }),
    ).rejects.toThrow(ValidationError);
  });

  it("refuses a replay of an already-redeemed code", async () => {
    const { client, code } = await approvedCode();
    const request = {
      code,
      clientId: client.Id.toString(),
      redirectUri: REDIRECT,
      codeVerifier: VERIFIER,
    };

    await service.exchangeCode(request);

    await expect(service.exchangeCode(request)).rejects.toThrow(
      ValidationError,
    );

    // And crucially, no second token was minted.
    expect(apiTokens.rows).toHaveLength(1);
  });

  // A reset or ban committing between the owner check and the insert: the
  // repository's locked re-check refuses, and no token comes out of it.
  it("refuses when the owner changed while the code was being redeemed", async () => {
    const { client, code } = await approvedCode();
    codes.ownerChanged = true;

    await expect(
      service.exchangeCode({
        code,
        clientId: client.Id.toString(),
        redirectUri: REDIRECT,
        codeVerifier: VERIFIER,
      }),
    ).rejects.toThrow("That authorization code is not valid.");
    expect(apiTokens.rows).toHaveLength(0);
  });

  // RFC 6749 §4.1.2: a spent code presented again means it leaked, so the
  // token its first redemption bought is revoked too — even when the replay
  // itself cannot pass PKCE, which is the usual shape of an interception.
  it("revokes the token a replayed code originally minted", async () => {
    const { client, code } = await approvedCode();
    const request = {
      code,
      clientId: client.Id.toString(),
      redirectUri: REDIRECT,
      codeVerifier: VERIFIER,
    };
    await service.exchangeCode(request);
    const minted = apiTokens.rows[0]!;
    expect(minted.RevokedAt).toBeNull();
    expect(codes.rows[0]!.IssuedTokenId?.toString()).toBe(minted.Id.toString());

    await expect(
      service.exchangeCode({ ...request, codeVerifier: "not-the-verifier" }),
    ).rejects.toThrow("That authorization code is not valid.");

    expect(minted.RevokedAt).not.toBeNull();
    // …and its live sockets are told to close, after the revoke committed.
    expect(onTokensRevoked).toHaveBeenCalledTimes(1);
    expect(onTokensRevoked).toHaveBeenCalledWith(userId);
  });

  it("still closes sockets when the replayed code's token is already gone", async () => {
    const { client, code } = await approvedCode();
    const request = {
      code,
      clientId: client.Id.toString(),
      redirectUri: REDIRECT,
      codeVerifier: VERIFIER,
    };
    await service.exchangeCode(request);
    apiTokens.rows.splice(0);

    await expect(service.exchangeCode(request)).rejects.toThrow(
      "That authorization code is not valid.",
    );

    expect(onTokensRevoked).toHaveBeenCalledWith(userId);
  });

  it("publishes nothing for a code that never minted a token, or a normal redemption", async () => {
    const { client, code } = await approvedCode();
    await service.exchangeCode({
      code,
      clientId: client.Id.toString(),
      redirectUri: REDIRECT,
      codeVerifier: VERIFIER,
    });
    await expect(
      service.exchangeCode({
        code: "sfc_not-a-real-code",
        clientId: client.Id.toString(),
        redirectUri: REDIRECT,
        codeVerifier: VERIFIER,
      }),
    ).rejects.toThrow("That authorization code is not valid.");

    expect(onTokensRevoked).not.toHaveBeenCalled();
  });

  // The loser of a concurrent redemption reaches the repository's conditional
  // write with a code that looked redeemable. That must read like any other
  // invalid code, not leak the repository's own wording.
  it("answers a lost consume race like any other invalid code", async () => {
    const { client, code } = await approvedCode();
    codes.redeem = async () => {
      throw new OAuthAuthorizationCodeAlreadyUsedError();
    };

    await expect(
      service.exchangeCode({
        code,
        clientId: client.Id.toString(),
        redirectUri: REDIRECT,
        codeVerifier: VERIFIER,
      }),
    ).rejects.toThrow("That authorization code is not valid.");

    expect(apiTokens.rows).toHaveLength(0);
  });

  it("revokes the winner's token when a concurrent redemption loses", async () => {
    const { client, code } = await approvedCode();
    const request = {
      code,
      clientId: client.Id.toString(),
      redirectUri: REDIRECT,
      codeVerifier: VERIFIER,
    };
    const stored = codes.rows[0];
    const beforeRedemption = Object.assign(
      Object.create(Object.getPrototypeOf(stored)) as OAuthAuthorizationCode,
      stored,
    );
    await service.exchangeCode(request);
    // The loser read the code before the winner consumed it.
    const read = codes.findByCodeHash.bind(codes);
    let reads = 0;
    codes.findByCodeHash = async (hash) =>
      ++reads === 1 ? beforeRedemption : read(hash);

    await expect(service.exchangeCode(request)).rejects.toThrow(
      "That authorization code is not valid.",
    );

    expect(onTokensRevoked).toHaveBeenCalledWith(userId);
  });

  it("answers every failure with the same message", async () => {
    // A token endpoint that distinguished "no such code" from "wrong verifier"
    // would be an oracle for narrowing down a stolen one.
    const { client, code } = await approvedCode();
    const base = {
      clientId: client.Id.toString(),
      redirectUri: REDIRECT,
      codeVerifier: VERIFIER,
    };

    const messages = await Promise.all(
      [
        { ...base, code: "sfc_nothing" },
        { ...base, code, codeVerifier: "wrong" },
        { ...base, code, redirectUri: "https://client.example/other" },
      ].map((request) =>
        service.exchangeCode(request).catch((error: Error) => error.message),
      ),
    );

    expect(new Set(messages).size).toBe(1);
  });
});
