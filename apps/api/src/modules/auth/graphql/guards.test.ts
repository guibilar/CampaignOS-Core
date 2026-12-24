import { describe, expect, it } from "vitest";
import {
  ApiTokenScope,
  AuthenticationError,
  ForbiddenError,
  User,
} from "@campaignos/domain";
import {
  requireCurrentUser,
  requirePasswordSession,
  requireSysAdmin,
  requireUnrestrictedCredential,
} from "./guards";
import type { GraphQLContext } from "../../../graphql/context";

function makeContext(
  currentUser: User | null,
  tokenKind: GraphQLContext["tokenKind"] = "JWT",
): GraphQLContext {
  return { currentUser, tokenKind } as GraphQLContext;
}

function makeSysAdmin(): User {
  const user = User.create({
    email: "admin@example.com",
    password: "hashed-password-placeholder",
  });
  user.promoteToSysAdmin();

  return user;
}

describe("requireCurrentUser", () => {
  it("throws AuthenticationError when there is no current user", () => {
    const context = makeContext(null);

    expect(() => requireCurrentUser(context)).toThrow(AuthenticationError);
  });

  it("returns the current user when authenticated", () => {
    const user = User.create({
      email: "user@example.com",
      password: "hashed-password-placeholder",
    });
    const context = makeContext(user);

    expect(requireCurrentUser(context)).toBe(user);
  });
});

describe("requireSysAdmin", () => {
  it("throws AuthenticationError when there is no current user", () => {
    const context = makeContext(null);

    expect(() => requireSysAdmin(context)).toThrow(AuthenticationError);
  });

  it("throws ForbiddenError for a non-SysAdmin user", () => {
    const user = User.create({
      email: "user@example.com",
      password: "hashed-password-placeholder",
    });
    const context = makeContext(user);

    expect(() => requireSysAdmin(context)).toThrow(ForbiddenError);
  });

  it("returns the current user when they are a SysAdmin", () => {
    const user = makeSysAdmin();

    expect(requireSysAdmin(makeContext(user))).toBe(user);
  });

  it("refuses a SysAdmin authenticated with an API token", () => {
    // The escalation this closes: a token minted to let an AI assistant read
    // one campaign also reached adminUsers, adminAuditLog, banUser and
    // promoteToSysAdmin, because none of those name a campaign and so the
    // token's campaign restriction never ran.
    expect(() =>
      requireSysAdmin(makeContext(makeSysAdmin(), "API_TOKEN")),
    ).toThrow(ForbiddenError);
  });
});

describe("requirePasswordSession", () => {
  const user = User.create({
    email: "user@example.com",
    password: "hashed-password-placeholder",
  });

  it("throws AuthenticationError when logged out", () => {
    expect(() => requirePasswordSession(makeContext(null, null))).toThrow(
      AuthenticationError,
    );
  });

  it("allows a password-backed JWT session", () => {
    expect(requirePasswordSession(makeContext(user, "JWT"))).toBe(user);
  });

  it("refuses a caller authenticated with an API token", () => {
    // Without this, a leaked READ_ONLY token calls createApiToken, asks for
    // READ_WRITE, and every limit chosen at creation evaporates.
    expect(() =>
      requirePasswordSession(makeContext(user, "API_TOKEN")),
    ).toThrow(ForbiddenError);
  });
});

describe("requireUnrestrictedCredential", () => {
  const user = User.create({
    email: "user@example.com",
    password: "hashed-password-placeholder",
  });

  function withScope(campaignIds: string[] | null): GraphQLContext {
    return {
      currentUser: user,
      tokenKind: campaignIds ? "API_TOKEN" : "JWT",
      tokenScope: campaignIds
        ? { scope: ApiTokenScope.READ_WRITE, campaignIds }
        : null,
    } as GraphQLContext;
  }

  // Nothing account-level names a campaign, so requireCampaignMember never
  // holds a restricted token to its list there.
  it("refuses a token restricted to particular campaigns", () => {
    expect(() => requireUnrestrictedCredential(withScope(["c1"]))).toThrow(
      ForbiddenError,
    );
  });

  it("passes an unrestricted token and a password session", () => {
    expect(requireUnrestrictedCredential(withScope([]))).toBe(user);
    expect(requireUnrestrictedCredential(withScope(null))).toBe(user);
  });
});
