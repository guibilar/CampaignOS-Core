import { beforeEach, describe, expect, it, vi } from "vitest";
import { AuthenticationError, NotFoundError, User } from "@campaignos/domain";

import type { GraphQLContext } from "../../../../graphql/context";
import { OAuthClient } from "@campaignos/domain";

const validateAuthorizationRequest = vi.fn();
const approveAuthorization = vi.fn();

vi.mock("../../../../graphql/oauthInstance", () => ({
  oauthService: {
    get validateAuthorizationRequest() {
      return validateAuthorizationRequest;
    },
    get approveAuthorization() {
      return approveAuthorization;
    },
  },
}));

const { Query } = await import("./Query");
const { Mutation } = await import("./Mutation");

const user = User.create({
  email: "user@example.com",
  password: "hashed-password-placeholder",
});

const verifyCurrentPassword = vi.fn();
const consume = vi.fn();

function context(overrides: Partial<GraphQLContext> = {}): GraphQLContext {
  return {
    currentUser: user,
    tokenKind: "JWT",
    clientIp: "203.0.113.7",
    rateLimiter: { consume },
    accountService: { verifyCurrentPassword },
    ...overrides,
  } as unknown as GraphQLContext;
}

const approveInput = {
  clientId: "b3b6a1f6-6f6e-4a0f-9a5a-8b9d1c2e3f40",
  redirectUri: "https://client.example/cb",
  codeChallenge: "aSV53TZYidmhGUPJ-N25qNVbtIo1y5pZyrykU7Sforg",
  codeChallengeMethod: "S256",
  scope: "READ_ONLY" as const,
  currentPassword: "current-password",
};

beforeEach(() => {
  vi.clearAllMocks();
  verifyCurrentPassword.mockResolvedValue(undefined);
  consume.mockResolvedValue({ allowed: true, retryAfterMs: 0 });
});

/**
 * These two resolvers are the only user-facing surface of the OAuth flow —
 * everything else a person sees is a redirect. So the error *code* is not a
 * detail: it is what the consent page branches on to decide between "sign in
 * again" and "something broke".
 *
 * Both shipped without toGraphQLError, and every domain error came out as
 * INTERNAL_SERVER_ERROR. Nothing failed: the guards threw correctly, the flow
 * refused what it should refuse, and the only visible symptom was a wrong
 * word on a screen no test rendered. These assert the mapping directly.
 */
describe("Query.oauthConsentRequest", () => {
  it("reports a signed-out caller as UNAUTHENTICATED, not a server error", async () => {
    await expect(
      Query.oauthConsentRequest(
        undefined,
        {
          clientId: approveInput.clientId,
          redirectUri: "https://a.example/cb",
        },
        context({ currentUser: null }),
      ),
    ).rejects.toMatchObject({ extensions: { code: "UNAUTHENTICATED" } });

    // And it refuses before asking the service anything — an unauthenticated
    // probe here is a way to enumerate registered clients.
    expect(validateAuthorizationRequest).not.toHaveBeenCalled();
  });

  it("passes a domain NotFoundError through as NOT_FOUND", async () => {
    validateAuthorizationRequest.mockRejectedValue(
      new NotFoundError("Unknown client."),
    );

    await expect(
      Query.oauthConsentRequest(
        undefined,
        { clientId: "nope", redirectUri: "https://a.example/cb" },
        context(),
      ),
    ).rejects.toMatchObject({ extensions: { code: "NOT_FOUND" } });
  });

  it("shows the redirect target's true host, not the userinfo before it", async () => {
    // `https://campaignos.example@evil.example/cb` reads as the real thing to
    // a person skimming the URL. The consent screen must name evil.example,
    // because the host is the only part of this the user can actually check.
    validateAuthorizationRequest.mockResolvedValue(
      OAuthClient.create({
        clientName: "Some Client",
        redirectUris: ["https://campaignos.example@evil.example/cb"],
      }),
    );

    await expect(
      Query.oauthConsentRequest(
        undefined,
        {
          clientId: approveInput.clientId,
          redirectUri: "https://campaignos.example@evil.example/cb",
        },
        context(),
      ),
    ).resolves.toMatchObject({ redirectHost: "evil.example" });
  });
});

describe("Mutation.approveOAuthAuthorization", () => {
  it("reports an API-token caller as FORBIDDEN, not a server error", async () => {
    // The guard is right to refuse — a leaked read-only token must not be able
    // to mint a read-write one by walking this flow against itself. What was
    // wrong was the telling: "unexpected error" gives the user nothing to do,
    // while FORBIDDEN plus the guard's own message names the actual rule.
    await expect(
      Mutation.approveOAuthAuthorization(
        undefined,
        { input: approveInput },
        context({ tokenKind: "API_TOKEN" }),
      ),
    ).rejects.toMatchObject({ extensions: { code: "FORBIDDEN" } });

    expect(approveAuthorization).not.toHaveBeenCalled();
  });

  // The grant mints a token that survives a password change and a sign-out
  // everywhere, so a borrowed session alone must not be able to approve one.
  it("requires the current password before approving", async () => {
    verifyCurrentPassword.mockRejectedValue(
      new AuthenticationError("Your current password is incorrect."),
    );

    await expect(
      Mutation.approveOAuthAuthorization(
        undefined,
        { input: approveInput },
        context(),
      ),
    ).rejects.toMatchObject({ extensions: { code: "UNAUTHENTICATED" } });

    expect(verifyCurrentPassword).toHaveBeenCalledWith(
      user.Id.toString(),
      "current-password",
    );
    expect(approveAuthorization).not.toHaveBeenCalled();
  });

  it("shares createApiToken's per-user and per-IP mint limit", async () => {
    consume.mockResolvedValue({ allowed: false, retryAfterMs: 1_000 });

    await expect(
      Mutation.approveOAuthAuthorization(
        undefined,
        { input: approveInput },
        context(),
      ),
    ).rejects.toMatchObject({ extensions: { code: "TOO_MANY_REQUESTS" } });

    expect(consume).toHaveBeenCalledWith(
      `apiToken:user:${user.Id.toString()}`,
      expect.any(Number),
      expect.any(Number),
    );
    expect(consume).toHaveBeenCalledWith(
      "apiToken:ip:203.0.113.7",
      expect.any(Number),
      expect.any(Number),
    );
    expect(consume).toHaveBeenCalledWith(
      `reauth:user:${user.Id.toString()}`,
      expect.any(Number),
      expect.any(Number),
    );
    expect(approveAuthorization).not.toHaveBeenCalled();
  });

  it("reports a signed-out caller as UNAUTHENTICATED", async () => {
    await expect(
      Mutation.approveOAuthAuthorization(
        undefined,
        { input: approveInput },
        context({ currentUser: null }),
      ),
    ).rejects.toMatchObject({ extensions: { code: "UNAUTHENTICATED" } });
  });

  it("passes a domain NotFoundError through as NOT_FOUND", async () => {
    approveAuthorization.mockRejectedValue(
      new NotFoundError("Unknown client."),
    );

    await expect(
      Mutation.approveOAuthAuthorization(
        undefined,
        { input: approveInput },
        context(),
      ),
    ).rejects.toMatchObject({ extensions: { code: "NOT_FOUND" } });
  });

  it("binds the token to this deployment's own resource, never the client's", async () => {
    // `resource` arrives in the authorize request and is forwarded to the
    // consent page, so it is visible to anyone forging a consent URL. It is
    // deliberately not an input here: the value handed to the service is
    // computed server-side, so a client cannot bind its token to a resource of
    // its choosing.
    approveAuthorization.mockResolvedValue({ code: "sfc_abc" });

    const url = await Mutation.approveOAuthAuthorization(
      undefined,
      { input: { ...approveInput, state: "xyz" } },
      context(),
    );

    expect(approveAuthorization).toHaveBeenCalledWith(
      user.Id.toString(),
      expect.objectContaining({ resource: expect.stringMatching(/\/mcp$/) }),
    );
    expect(url).toBe("https://client.example/cb?code=sfc_abc&state=xyz");
  });

  it("percent-encodes state rather than letting it shape the redirect", async () => {
    approveAuthorization.mockResolvedValue({ code: "sfc_abc" });

    const url = await Mutation.approveOAuthAuthorization(
      undefined,
      { input: { ...approveInput, state: "a&code=attacker\r\nX: 1" } },
      context(),
    );

    expect(url).not.toContain("\r");
    // One `code=` — a state value cannot append a second one and hope the
    // client reads the wrong half.
    expect(url.match(/[?&]code=/g)).toHaveLength(1);
  });
});
