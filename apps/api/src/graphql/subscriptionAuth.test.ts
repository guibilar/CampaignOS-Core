import { describe, expect, it, vi } from "vitest";
import {
  ApiToken,
  ApiTokenScope,
  CampaignMember,
  User,
  UserId,
  UserRole,
} from "@campaignos/domain";

import {
  currentCampaignMembership,
  onSubscriptionSessionRevoked,
} from "./subscriptionAuth";
import type { GraphQLContext } from "./context";

const userId = "11111111-1111-1111-1111-111111111111";
const campaignId = "campaign-1";

function makeUser(
  overrides: { bannedAt?: Date | null; deletedAt?: Date | null } = {},
): User {
  const createdAt = new Date("2024-01-01T00:00:00Z");

  return User.rehydrate({
    id: UserId.fromString(userId),
    email: "user@example.com",
    password: "hashed-password-placeholder",
    campaignOsNumber: "000000001",
    role: UserRole.USER,
    displayName: "user",
    avatarUrl: null,
    failedLoginAttempts: 0,
    lockedUntil: null,
    lastLoginAt: null,
    deletedAt: overrides.deletedAt ?? null,
    bannedAt: overrides.bannedAt ?? null,
    sessionsValidFrom: createdAt,
    createdAt,
    updatedAt: createdAt,
  });
}

const membership = CampaignMember.create({
  campaignId,
  userId: UserId.fromString(userId),
  role: "PLAYER",
});

function makeApiToken(campaignIds: string[] = []): ApiToken {
  return ApiToken.create({
    userId: UserId.fromString(userId),
    name: "stream",
    tokenHash: "hash",
    scope: ApiTokenScope.READ_ONLY,
    campaignIds,
  });
}

function makeContext(
  overrides: Partial<GraphQLContext> & {
    findUsableById?: () => Promise<ApiToken | null>;
    user?: User | null;
  } = {},
): GraphQLContext {
  const { findUsableById, user, ...rest } = overrides;

  return {
    currentUserId: userId,
    tokenKind: "API_TOKEN",
    tokenClaims: null,
    tokenScope: { scope: ApiTokenScope.READ_ONLY, campaignIds: [] },
    apiTokenId: "token-1",
    apiTokenService: {
      findUsableById:
        findUsableById ?? vi.fn().mockResolvedValue(makeApiToken()),
    },
    userRepository: {
      findById: vi
        .fn()
        .mockResolvedValue(user === undefined ? makeUser() : user),
    },
    campaignMemberService: {
      getMembership: vi.fn().mockResolvedValue(membership),
    },
    ...rest,
  } as unknown as GraphQLContext;
}

describe("currentCampaignMembership with an API token", () => {
  it("delivers to a live, unrestricted token", () => {
    // Before this, every event on an API-token subscription was dropped
    // because the JWT-only claims check failed — safe, but silently broken,
    // and the obvious "fix" of deleting that check would have let a revoked
    // token keep streaming.
    return expect(
      currentCampaignMembership(makeContext(), campaignId),
    ).resolves.toBe(membership);
  });

  it("stops delivering once the token is revoked mid-stream", async () => {
    // The whole point: an SSE connection outlives the decision made when it
    // opened, so revocation has to be re-derived per event.
    const context = makeContext({
      findUsableById: vi.fn().mockResolvedValue(null),
    });

    await expect(
      currentCampaignMembership(context, campaignId),
    ).resolves.toBeNull();
  });

  it("stops delivering once the account is banned mid-stream", async () => {
    const context = makeContext({ user: makeUser({ bannedAt: new Date() }) });

    await expect(
      currentCampaignMembership(context, campaignId),
    ).resolves.toBeNull();
  });

  it("stops delivering once the account is soft-deleted mid-stream", async () => {
    const context = makeContext({ user: makeUser({ deletedAt: new Date() }) });

    await expect(
      currentCampaignMembership(context, campaignId),
    ).resolves.toBeNull();
  });

  it("drops events for a campaign outside the token's restriction", async () => {
    // requireCampaignMember narrows what a restricted token may request;
    // this narrows what it may be pushed.
    const context = makeContext({
      tokenScope: {
        scope: ApiTokenScope.READ_ONLY,
        campaignIds: ["some-other-campaign"],
      },
    });

    await expect(
      currentCampaignMembership(context, campaignId),
    ).resolves.toBeNull();
  });

  it("delivers for a campaign the restriction names", async () => {
    const context = makeContext({
      tokenScope: { scope: ApiTokenScope.READ_ONLY, campaignIds: [campaignId] },
    });

    await expect(currentCampaignMembership(context, campaignId)).resolves.toBe(
      membership,
    );
  });

  it("refuses when the context carries no token id to re-read", async () => {
    const context = makeContext({ apiTokenId: null });

    await expect(
      currentCampaignMembership(context, campaignId),
    ).resolves.toBeNull();
  });
});

describe("currentCampaignMembership with a JWT session", () => {
  function jwtContext(overrides: Partial<GraphQLContext> = {}): GraphQLContext {
    return makeContext({
      tokenKind: "JWT",
      tokenClaims: { sub: userId, issuedAt: 2_000_000_000 },
      tokenScope: null,
      apiTokenId: null,
      ...overrides,
    });
  }

  it("delivers to a live session", async () => {
    await expect(
      currentCampaignMembership(jwtContext(), campaignId),
    ).resolves.toBe(membership);
  });

  it("stops delivering once the account is banned mid-stream", async () => {
    const context = jwtContext({
      userRepository: {
        findById: vi.fn().mockResolvedValue(makeUser({ bannedAt: new Date() })),
      },
    } as unknown as Partial<GraphQLContext>);

    await expect(
      currentCampaignMembership(context, campaignId),
    ).resolves.toBeNull();
  });

  it("stops delivering once the session token has expired", async () => {
    // jwt.verify only checked `exp` when the socket's context was built; a
    // live subscription outlived its token.
    const expired = jwtContext({
      tokenClaims: {
        sub: userId,
        issuedAt: 2_000_000_000,
        expiresAt: Math.floor(Date.now() / 1000) - 1,
      },
    });
    const live = jwtContext({
      tokenClaims: {
        sub: userId,
        issuedAt: 2_000_000_000,
        expiresAt: Math.floor(Date.now() / 1000) + 3600,
      },
    });

    await expect(
      currentCampaignMembership(expired, campaignId),
    ).resolves.toBeNull();
    await expect(currentCampaignMembership(live, campaignId)).resolves.toBe(
      membership,
    );
  });

  it("refuses when there are no claims to check", async () => {
    await expect(
      currentCampaignMembership(jwtContext({ tokenClaims: null }), campaignId),
    ).resolves.toBeNull();
  });

  it("refuses when there is no authenticated user at all", async () => {
    await expect(
      currentCampaignMembership(
        jwtContext({ currentUserId: null }),
        campaignId,
      ),
    ).resolves.toBeNull();
  });
});

describe("currentCampaignMembership's session-revoked signal", () => {
  function jwtContext(overrides: Partial<GraphQLContext> = {}): GraphQLContext {
    return makeContext({
      tokenKind: "JWT",
      tokenClaims: { sub: userId, issuedAt: 2_000_000_000 },
      tokenScope: null,
      apiTokenId: null,
      ...overrides,
    });
  }

  // A password change in another tab bumps sessionsValidFrom past this
  // socket's claims. Dropping events alone left the tab silently deaf while
  // its queries kept working on the new cookie; the transport closes the
  // socket instead so it reconnects with the current one.
  it("fires when the credential itself has gone stale", async () => {
    const context = jwtContext({
      tokenClaims: { sub: userId, issuedAt: 1 },
    });
    const revoked = vi.fn();
    onSubscriptionSessionRevoked(context, revoked);

    await expect(
      currentCampaignMembership(context, campaignId),
    ).resolves.toBeNull();
    expect(revoked).toHaveBeenCalledTimes(1);
  });

  it("fires for an API token revoked mid-stream", async () => {
    const context = makeContext({
      findUsableById: vi.fn().mockResolvedValue(null),
    });
    const revoked = vi.fn();
    onSubscriptionSessionRevoked(context, revoked);

    await currentCampaignMembership(context, campaignId);

    expect(revoked).toHaveBeenCalledTimes(1);
  });

  // Losing a campaign is not a dead credential: the other streams on this
  // socket may still be the reader's to receive.
  it("does not fire when only the membership has ended", async () => {
    const context = jwtContext({
      campaignMemberService: {
        getMembership: vi.fn().mockResolvedValue(null),
      },
    } as unknown as Partial<GraphQLContext>);
    const revoked = vi.fn();
    onSubscriptionSessionRevoked(context, revoked);

    await expect(
      currentCampaignMembership(context, campaignId),
    ).resolves.toBeNull();
    expect(revoked).not.toHaveBeenCalled();
  });

  it("does not fire for a live session", async () => {
    const context = jwtContext();
    const revoked = vi.fn();
    onSubscriptionSessionRevoked(context, revoked);

    await currentCampaignMembership(context, campaignId);

    expect(revoked).not.toHaveBeenCalled();
  });
});
