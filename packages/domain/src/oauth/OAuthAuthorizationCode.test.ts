import { describe, expect, it } from "vitest";

import { ApiTokenId, ApiTokenScope, MAX_TOKEN_CAMPAIGNS } from "../apiToken";
import { ValidationError } from "../shared";
import { UserId } from "../user";
import { OAuthClientId } from "./OAuthClientId";
import {
  AUTHORIZATION_CODE_TTL_MS,
  OAuthAuthorizationCode,
} from "./OAuthAuthorizationCode";

function code(
  overrides: Partial<Parameters<typeof OAuthAuthorizationCode.create>[0]> = {},
) {
  return OAuthAuthorizationCode.create({
    clientId: OAuthClientId.create(),
    userId: UserId.create(),
    codeHash: "hash",
    redirectUri: "https://app.example/cb",
    codeChallenge: "E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM",
    codeChallengeMethod: "S256",
    scope: ApiTokenScope.READ_ONLY,
    resource: "https://campaignos.example/mcp",
    ...overrides,
  });
}

describe("PKCE", () => {
  it("requires S256 and refuses plain", () => {
    // "plain" puts the verifier itself in the authorization request, so
    // anyone who can read that request can redeem the code — which is the
    // exact attack PKCE exists to stop. Refused in the aggregate so no call
    // site can be talked into allowing it.
    expect(() => code({ codeChallengeMethod: "plain" })).toThrow(
      /S256 PKCE code challenge method/,
    );
    expect(() => code({ codeChallengeMethod: "" })).toThrow(ValidationError);
  });

  it("requires a non-empty challenge", () => {
    expect(() => code({ codeChallenge: "   " })).toThrow(ValidationError);
  });
});

describe("lifetime", () => {
  it("expires a minute after issue", () => {
    const now = new Date("2026-08-04T12:00:00.000Z");
    const issued = code({ now });

    expect(issued.ExpiresAt.getTime()).toBe(
      now.getTime() + AUTHORIZATION_CODE_TTL_MS,
    );
    expect(issued.isRedeemable(now)).toBe(true);
  });

  it("is not redeemable once expired", () => {
    const now = new Date("2026-08-04T12:00:00.000Z");
    const issued = code({ now });
    const later = new Date(now.getTime() + AUTHORIZATION_CODE_TTL_MS + 1);

    expect(issued.isExpired(later)).toBe(true);
    expect(issued.isRedeemable(later)).toBe(false);
  });

  it("is expired AT its expiry instant, not one millisecond before", () => {
    const now = new Date("2026-08-04T12:00:00.000Z");
    const issued = code({ now });
    const expiresAt = issued.ExpiresAt;

    expect(issued.isExpired(new Date(expiresAt.getTime() - 1))).toBe(false);
    expect(issued.isExpired(expiresAt)).toBe(true);
    expect(issued.isRedeemable(expiresAt)).toBe(false);
  });
});

describe("single use", () => {
  it("can be consumed once", () => {
    const issued = code();

    expect(issued.consume()).toBe(true);
    expect(issued.isConsumed()).toBe(true);
    expect(issued.isRedeemable()).toBe(false);
  });

  it("reports a second consumption rather than swallowing it", () => {
    // Deliberately not idempotent, unlike revoking a token: a second
    // redemption of the same code is what a stolen code being replayed looks
    // like, and the caller has to be able to tell that from a first use.
    const issued = code();

    issued.consume();

    expect(issued.consume()).toBe(false);
  });

  it("keeps the first consumption's timestamp", () => {
    const issued = code();
    const first = new Date("2026-08-04T12:00:10.000Z");

    issued.consume(first);
    issued.consume(new Date("2026-08-04T12:00:20.000Z"));

    expect(issued.ConsumedAt).toEqual(first);
  });
});

describe("what the code carries to the token endpoint", () => {
  it("keeps the scope, campaign restriction and resource the user approved", () => {
    // These three are the whole of what the resulting token may do, decided
    // at consent time and carried here so the token endpoint cannot widen
    // them.
    const issued = code({
      scope: ApiTokenScope.READ_WRITE,
      campaignIds: ["c1", "c2", "c1"],
      resource: "https://campaignos.example/mcp",
    });

    expect(issued.Scope).toBe(ApiTokenScope.READ_WRITE);
    expect(issued.CampaignIds).toEqual(["c1", "c2"]);
    expect(issued.Resource).toBe("https://campaignos.example/mcp");
  });

  it("pins the redirect URI the code was issued against", () => {
    // Re-checked at redemption: a code issued for one registered URI must not
    // be redeemable while claiming another.
    expect(code().RedirectUri).toBe("https://app.example/cb");
  });
});

describe("campaign restriction", () => {
  // Held to the same rules as the ApiToken it redeems for, because the code
  // is consumed before that token is minted — a list the token would refuse
  // must be refused at consent, not after the code is spent.
  it("dedupes the campaign list", () => {
    expect(code({ campaignIds: ["a", "a", "b"] }).CampaignIds).toEqual([
      "a",
      "b",
    ]);
  });

  it("refuses more campaigns than a token may be restricted to", () => {
    const campaignIds = Array.from(
      { length: MAX_TOKEN_CAMPAIGNS + 1 },
      (_, i) => `c${i}`,
    );

    expect(() => code({ campaignIds })).toThrow(ValidationError);
  });

  it("accepts exactly the maximum", () => {
    const campaignIds = Array.from(
      { length: MAX_TOKEN_CAMPAIGNS },
      (_, i) => `c${i}`,
    );

    expect(code({ campaignIds }).CampaignIds).toHaveLength(MAX_TOKEN_CAMPAIGNS);
  });

  it("refuses a malformed campaign id", () => {
    expect(() => code({ campaignIds: [" "] })).toThrow(ValidationError);
    expect(() => code({ campaignIds: ["a\u0000b"] })).toThrow(ValidationError);
  });
});

describe("the token a code was redeemed for", () => {
  it("is recorded by redeemFor, for a replay to revoke", () => {
    const issued = code();
    const tokenId = ApiTokenId.create();

    expect(issued.IssuedTokenId).toBeNull();
    expect(issued.redeemFor(tokenId)).toBe(true);
    expect(issued.isConsumed()).toBe(true);
    expect(issued.IssuedTokenId?.toString()).toBe(tokenId.toString());
  });

  it("is not overwritten by a second redemption", () => {
    const issued = code();
    const first = ApiTokenId.create();
    issued.redeemFor(first);

    expect(issued.redeemFor(ApiTokenId.create())).toBe(false);
    expect(issued.IssuedTokenId?.toString()).toBe(first.toString());
  });
});
