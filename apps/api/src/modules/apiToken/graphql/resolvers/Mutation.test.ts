import { beforeEach, describe, expect, it, vi } from "vitest";
import { AuthenticationError, User } from "@campaignos/domain";

import type { GraphQLContext } from "../../../../graphql/context";
import { Mutation } from "./Mutation";

const user = User.create({
  email: "user@example.com",
  password: "hashed-password-placeholder",
});

const verifyCurrentPassword = vi.fn();
const createToken = vi.fn();
const revokeToken = vi.fn();
const revokeMyTokensForClient = vi.fn();
const revokeAllMyTokens = vi.fn();
const consume = vi.fn();

function context(overrides: Partial<GraphQLContext> = {}): GraphQLContext {
  return {
    currentUser: user,
    tokenKind: "JWT",
    clientIp: "203.0.113.7",
    rateLimiter: { consume },
    accountService: { verifyCurrentPassword },
    apiTokenService: {
      createToken,
      revokeToken,
      revokeMyTokensForClient,
      revokeAllMyTokens,
    },
    pubSub: { publish: vi.fn() },
    ...overrides,
  } as unknown as GraphQLContext;
}

const input = {
  name: "Laptop",
  scope: "READ_WRITE" as const,
  currentPassword: "current-password",
};

beforeEach(() => {
  vi.clearAllMocks();
  verifyCurrentPassword.mockResolvedValue(undefined);
  consume.mockResolvedValue({ allowed: true, retryAfterMs: 0 });
  createToken.mockResolvedValue({ token: "sfp_x", apiToken: {} });
});

describe("Mutation.createApiToken", () => {
  // A token outlives a password change and a sign-out everywhere, so a
  // borrowed session must not be enough to leave one behind.
  it("refuses to mint without the current password", async () => {
    verifyCurrentPassword.mockRejectedValue(
      new AuthenticationError("Your current password is incorrect."),
    );

    await expect(
      Mutation.createApiToken(undefined, { input }, context()),
    ).rejects.toMatchObject({ extensions: { code: "UNAUTHENTICATED" } });

    expect(createToken).not.toHaveBeenCalled();
  });

  it("mints once the password checks out", async () => {
    await Mutation.createApiToken(undefined, { input }, context());

    expect(verifyCurrentPassword).toHaveBeenCalledWith(
      user.Id.toString(),
      "current-password",
    );
    expect(createToken).toHaveBeenCalledWith(
      user.Id.toString(),
      expect.objectContaining({ name: "Laptop", scope: "READ_WRITE" }),
      // Checked again, under a lock, as the token is inserted.
      user.SessionsValidFrom,
    );
  });

  // The limiter runs first, so the password check cannot be used to guess
  // faster than minting itself is allowed.
  it("checks the rate limit before the password", async () => {
    consume.mockResolvedValue({ allowed: false, retryAfterMs: 1_000 });

    await expect(
      Mutation.createApiToken(undefined, { input }, context()),
    ).rejects.toMatchObject({ extensions: { code: "TOO_MANY_REQUESTS" } });

    expect(verifyCurrentPassword).not.toHaveBeenCalled();
    // The budget every current-password check shares, whichever endpoint.
    expect(consume).toHaveBeenCalledWith(
      `reauth:user:${user.Id.toString()}`,
      expect.any(Number),
      expect.any(Number),
    );
  });
});

describe("Mutation.revokeApiToken", () => {
  // A token may burn itself; managing the owner's other credentials is the
  // owner's job, not one integration's.
  it("lets a token revoke only its own id", async () => {
    const asToken = context({ tokenKind: "API_TOKEN", apiTokenId: "t-self" });

    await expect(
      Mutation.revokeApiToken(undefined, { id: "t-other" }, asToken),
    ).rejects.toMatchObject({ extensions: { code: "NOT_FOUND" } });
    expect(revokeToken).not.toHaveBeenCalled();

    await expect(
      Mutation.revokeApiToken(undefined, { id: "t-self" }, asToken),
    ).resolves.toBe(true);
    expect(revokeToken).toHaveBeenCalledWith(user.Id.toString(), "t-self");
  });

  it("lets a password session revoke any of its own tokens", async () => {
    await expect(
      Mutation.revokeApiToken(
        undefined,
        { id: "t-other" },
        context({ apiTokenId: null }),
      ),
    ).resolves.toBe(true);
  });
});

// The bulk revocations are what reach tokens a bounded list cannot show, so a
// password session may use them; a token may not, since they burn the owner's
// other credentials.
describe("bulk token revocation", () => {
  it("revokes a client's tokens for a password session", async () => {
    revokeMyTokensForClient.mockResolvedValue(3);

    await expect(
      Mutation.revokeApiTokensForClient(
        undefined,
        { clientId: "client-1" },
        context(),
      ),
    ).resolves.toBe(3);
    expect(revokeMyTokensForClient).toHaveBeenCalledWith(
      user.Id.toString(),
      "client-1",
    );
  });

  it("revokes everything for a password session", async () => {
    revokeAllMyTokens.mockResolvedValue(7);

    await expect(
      Mutation.revokeAllApiTokens(undefined, {}, context()),
    ).resolves.toBe(7);
    expect(revokeAllMyTokens).toHaveBeenCalledWith(user.Id.toString());
  });

  it("refuses both to an API-token caller", async () => {
    const asToken = context({ tokenKind: "API_TOKEN", apiTokenId: "t-self" });

    await expect(
      Mutation.revokeApiTokensForClient(
        undefined,
        { clientId: "client-1" },
        asToken,
      ),
    ).rejects.toMatchObject({ extensions: { code: "FORBIDDEN" } });
    await expect(
      Mutation.revokeAllApiTokens(undefined, {}, asToken),
    ).rejects.toMatchObject({ extensions: { code: "FORBIDDEN" } });
    expect(revokeMyTokensForClient).not.toHaveBeenCalled();
    expect(revokeAllMyTokens).not.toHaveBeenCalled();
  });
});
