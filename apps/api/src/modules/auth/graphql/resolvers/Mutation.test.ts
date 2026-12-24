import { describe, expect, it, vi } from "vitest";
import { User, UserRepository } from "@campaignos/domain";

import { Mutation } from "./Mutation";
import type { GraphQLContext } from "../../../../graphql/context";
import {
  AUTH_EMAIL_RATE_LIMIT,
  AUTH_RATE_LIMIT,
  AUTH_RATE_WINDOW_MS,
} from "../../../../config/env";

type TestContext = GraphQLContext & {
  setAuthCookie: ReturnType<typeof vi.fn>;
  clearAuthCookie: ReturnType<typeof vi.fn>;
  userRepository: UserRepository;
};

function makeContext(
  overrides: Partial<GraphQLContext["authenticationService"]> = {},
  currentUser: User | null = null,
): TestContext {
  return {
    authenticationService: overrides as GraphQLContext["authenticationService"],
    setAuthCookie: vi.fn(),
    clearAuthCookie: vi.fn(),
    currentUser,
    pubSub: { publish: vi.fn() },
    userRepository: {
      findById: vi.fn(),
      findByEmail: vi.fn(),
      existsByEmail: vi.fn(),
      create: vi.fn(),
      update: vi.fn(),
      revokeSessions: vi.fn(),
      listPaginated: vi.fn(),
    },
    // Always-allow limiter: throttling has its own tests
    // (rateLimitGuard.test.ts), these cover the resolver's own behavior.
    clientIp: "127.0.0.1",
    rateLimiter: {
      consume: vi.fn().mockResolvedValue({ allowed: true, retryAfterMs: 0 }),
    },
  } as unknown as TestContext;
}

describe("Mutation.login", () => {
  it("sets the auth cookie with the issued token", async () => {
    const user = User.create({
      email: "user@example.com",
      password: "hashed-password-placeholder",
    });
    const context = makeContext({
      login: vi.fn().mockResolvedValue({ token: "jwt-token", user }),
    });

    const result = await Mutation.login(
      undefined,
      { input: { email: "user@example.com", password: "secret-long-enough" } },
      context,
    );

    expect(context.setAuthCookie).toHaveBeenCalledWith("jwt-token");
    expect(result).toEqual({ token: "jwt-token", user });
  });

  // The tight per-address budget has to be keyed on the source too. On a bare
  // email key, AUTH_RATE_LIMIT requests from anywhere spend a known victim's
  // entire login budget and lock them out of their own account for the
  // window — an unauthenticated denial of service against any address.
  it("keys the tight bucket on ip+email and keeps only a loose email-only one", async () => {
    const user = User.create({
      email: "user@example.com",
      password: "hashed-password-placeholder",
    });
    const context = makeContext({
      login: vi.fn().mockResolvedValue({ token: "jwt-token", user }),
    });

    await Mutation.login(
      undefined,
      {
        input: { email: " User@Example.com ", password: "secret-long-enough" },
      },
      context,
    );

    expect(context.rateLimiter.consume).toHaveBeenCalledWith(
      "login:ip:127.0.0.1",
      AUTH_RATE_LIMIT,
      AUTH_RATE_WINDOW_MS,
    );
    // Normalized before it becomes part of a key, so casing and padding
    // can't be used to mint fresh buckets for the same address.
    expect(context.rateLimiter.consume).toHaveBeenCalledWith(
      "login:ip+email:127.0.0.1|user@example.com",
      AUTH_RATE_LIMIT,
      AUTH_RATE_WINDOW_MS,
    );
    // Still bucketed on the address alone, to bound a distributed run no
    // per-source counter can see — but on a budget too high to be spent as a
    // lockout.
    expect(context.rateLimiter.consume).toHaveBeenCalledWith(
      "login:email:user@example.com",
      AUTH_EMAIL_RATE_LIMIT,
      AUTH_RATE_WINDOW_MS,
    );
    expect(AUTH_EMAIL_RATE_LIMIT).toBeGreaterThan(AUTH_RATE_LIMIT);
  });

  it("rejects and never reaches the service once a bucket is exhausted", async () => {
    const context = makeContext({ login: vi.fn() });
    vi.mocked(context.rateLimiter.consume).mockResolvedValue({
      allowed: false,
      retryAfterMs: 1000,
    });

    await expect(
      Mutation.login(
        undefined,
        {
          input: { email: "user@example.com", password: "secret-long-enough" },
        },
        context,
      ),
    ).rejects.toThrow();

    expect(context.authenticationService.login).not.toHaveBeenCalled();
    expect(context.setAuthCookie).not.toHaveBeenCalled();
  });
});

describe("Mutation.registerUser", () => {
  it("sets the auth cookie with the issued token", async () => {
    const user = User.create({
      email: "new@example.com",
      password: "hashed-password-placeholder",
    });
    const context = makeContext({
      register: vi.fn().mockResolvedValue({ token: "jwt-token", user }),
    });

    const result = await Mutation.registerUser(
      undefined,
      {
        input: {
          email: "new@example.com",
          password: "secret-long-enough",
          inviteToken: "invite-token",
        },
      },
      context,
    );

    expect(context.setAuthCookie).toHaveBeenCalledWith("jwt-token");
    expect(result).toEqual({ token: "jwt-token", user });
  });
});

describe("Mutation.logout", () => {
  it("clears the auth cookie and returns true", async () => {
    const context = makeContext();

    const result = await Mutation.logout(undefined, undefined, context);

    expect(context.clearAuthCookie).toHaveBeenCalled();
    expect(result).toBe(true);
  });

  // Clearing the cookie only stops the browser from presenting the token. The
  // same token is handed to the client in AuthPayload.token and accepted from
  // an Authorization header, so without bumping sessionsValidFrom a copy taken
  // off a shared machine stays usable for the rest of its 8h life.
  it("revokes the caller's sessions server-side and persists it", async () => {
    const user = User.create({
      email: "user@example.com",
      password: "hashed-password-placeholder",
    });
    const before = user.SessionsValidFrom.getTime();
    const context = makeContext({}, user);

    // Wait until the clock has actually moved past `before` (a fixed short
    // sleep can return within the same millisecond).
    while (Date.now() <= before) {
      await new Promise((resolve) => setTimeout(resolve, 1));
    }
    const result = await Mutation.logout(undefined, undefined, context);

    expect(user.SessionsValidFrom.getTime()).toBeGreaterThan(before);
    // Only the one column — never the request-start snapshot of the row.
    expect(context.userRepository.revokeSessions).toHaveBeenCalledWith(
      user.Id,
      user.SessionsValidFrom,
    );
    expect(context.userRepository.update).not.toHaveBeenCalled();
    expect(context.clearAuthCookie).toHaveBeenCalled();
    expect(result).toBe(true);
    // Open sockets on other tabs are re-checked and closed now, not on their
    // next event — published after the revocation write.
    expect(context.pubSub.publish).toHaveBeenCalledWith("accessRevoked", "*", {
      kind: "SESSION",
      userId: user.Id.toString(),
    });
  });

  // Logging out must not start demanding a session: an expired or already
  // revoked token resolves to a null currentUser, and that caller still
  // deserves their cookie cleared rather than an error.
  it("still succeeds with no session, without touching the repository", async () => {
    const context = makeContext({}, null);

    const result = await Mutation.logout(undefined, undefined, context);

    expect(result).toBe(true);
    expect(context.clearAuthCookie).toHaveBeenCalled();
    expect(context.userRepository.revokeSessions).not.toHaveBeenCalled();
  });

  // A READ_WRITE token reaching logout used to revoke every session of its
  // owner — a third-party client signing the owner out of their browser.
  it("rejects an API token without revoking the owner's sessions", async () => {
    const user = User.create({
      email: "user@example.com",
      password: "hashed-password-placeholder",
    });
    const before = user.SessionsValidFrom.getTime();
    const context = makeContext({}, user);
    (context as { tokenKind: string }).tokenKind = "API_TOKEN";

    await expect(
      Mutation.logout(undefined, undefined, context),
    ).rejects.toThrow();

    expect(user.SessionsValidFrom.getTime()).toBe(before);
    expect(context.userRepository.revokeSessions).not.toHaveBeenCalled();
  });

  // The cookie is what the browser acts on, so it is cleared before the
  // revocation write — a failing database must not leave the client still
  // holding a live cookie.
  it("clears the cookie even when the revocation write fails", async () => {
    const user = User.create({
      email: "user@example.com",
      password: "hashed-password-placeholder",
    });
    const context = makeContext({}, user);
    vi.mocked(context.userRepository.revokeSessions).mockRejectedValue(
      new Error("database unavailable"),
    );

    await expect(
      Mutation.logout(undefined, undefined, context),
    ).rejects.toThrow();

    expect(context.clearAuthCookie).toHaveBeenCalled();
  });
});
