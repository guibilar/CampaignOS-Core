import { LocalImageStore } from "../../../entities/infrastructure/LocalImageStore";
import { describe, expect, it, vi } from "vitest";
import { AuthenticationError, User } from "@campaignos/domain";

import { Mutation } from "./Mutation";
import type { GraphQLContext } from "../../../../graphql/context";
import {
  AUTH_EMAIL_RATE_LIMIT,
  AUTH_RATE_LIMIT,
  AUTH_RATE_WINDOW_MS,
} from "../../../../config/env";

function makeContext(
  currentUser: User | null,
  accountService: Partial<GraphQLContext["accountService"]> = {},
  issueToken: () => string = () => "fresh-token",
  imageStorage: Partial<GraphQLContext["imageStorage"]> = {},
): GraphQLContext & {
  setAuthCookie: ReturnType<typeof vi.fn>;
  clearAuthCookie: ReturnType<typeof vi.fn>;
} {
  return {
    // Always-allow limiter: throttling has its own tests
    // (graphql/rateLimitGuard.test.ts, graphql/rateLimit.test.ts).
    clientIp: "127.0.0.1",
    rateLimiter: {
      consume: vi.fn().mockResolvedValue({ allowed: true, retryAfterMs: 0 }),
    },
    currentUser,
    accountService: accountService as GraphQLContext["accountService"],
    authenticationService: {
      issueToken: vi.fn(issueToken),
    } as unknown as GraphQLContext["authenticationService"],
    imageStorage: {
      save: vi
        .fn()
        .mockResolvedValue({ url: "/uploads/user/new.png", sizeBytes: 8 }),
      saveAndCommit: LocalImageStore.prototype.saveAndCommit,
      delete: vi.fn(),
      ...imageStorage,
    } as unknown as GraphQLContext["imageStorage"],
    setAuthCookie: vi.fn(),
    clearAuthCookie: vi.fn(),
    pubSub: { publish: vi.fn() },
  } as unknown as GraphQLContext & {
    setAuthCookie: ReturnType<typeof vi.fn>;
    clearAuthCookie: ReturnType<typeof vi.fn>;
  };
}

const fakeFile = { name: "a.png", type: "image/png" } as unknown as File;

const input = { currentPassword: "current-secret", newPassword: "new-secret" };

describe("Mutation.changePassword", () => {
  it("requires an authenticated caller", async () => {
    const context = makeContext(null);

    await expect(
      Mutation.changePassword(undefined, { input }, context),
    ).rejects.toThrow();
  });

  // The change invalidates every token issued before it — including the one
  // that authorized this request. Without the re-issue the caller's very
  // next request would 401 on their own successful password change.
  it("re-issues a token and sets it as the auth cookie", async () => {
    const user = User.create({
      email: "user@example.com",
      password: "hashed-password-placeholder",
    });
    const context = makeContext(user, {
      changePassword: vi.fn().mockResolvedValue(user),
    });

    const result = await Mutation.changePassword(undefined, { input }, context);

    expect(context.accountService.changePassword).toHaveBeenCalledWith(
      user.Id.toString(),
      input.currentPassword,
      input.newPassword,
    );
    expect(context.authenticationService.issueToken).toHaveBeenCalledWith(user);
    expect(context.setAuthCookie).toHaveBeenCalledWith("fresh-token");
    expect(result).toEqual({ token: "fresh-token", user });
  });

  it("does not touch the cookie when the service rejects", async () => {
    const user = User.create({
      email: "user@example.com",
      password: "hashed-password-placeholder",
    });
    const context = makeContext(user, {
      changePassword: vi
        .fn()
        .mockRejectedValue(new AuthenticationError("wrong password")),
    });

    await expect(
      Mutation.changePassword(undefined, { input }, context),
    ).rejects.toThrow();

    expect(context.setAuthCookie).not.toHaveBeenCalled();
  });

  // Verifying currentPassword makes this a brute-force surface for a stolen
  // session; the throttle keyed on the account and IP is what bounds it.
  it("throttles on both the user and the ip before touching the password", async () => {
    const user = User.create({
      email: "user@example.com",
      password: "hashed-password-placeholder",
    });
    const context = makeContext(user, {
      changePassword: vi.fn().mockResolvedValue(user),
    });

    await Mutation.changePassword(undefined, { input }, context);

    // Tight per source+account; only a loose ceiling per account, so a
    // stolen session elsewhere can't spend the owner's attempts.
    expect(context.rateLimiter.consume).toHaveBeenCalledWith(
      `changePassword:ip+user:127.0.0.1|${user.Id.toString()}`,
      AUTH_RATE_LIMIT,
      AUTH_RATE_WINDOW_MS,
    );
    expect(context.rateLimiter.consume).toHaveBeenCalledWith(
      `changePassword:user:${user.Id.toString()}`,
      AUTH_EMAIL_RATE_LIMIT,
      AUTH_RATE_WINDOW_MS,
    );
    expect(context.rateLimiter.consume).toHaveBeenCalledWith(
      "changePassword:ip:127.0.0.1",
      AUTH_RATE_LIMIT,
      AUTH_RATE_WINDOW_MS,
    );
  });

  it("rejects and never reaches the service once the limit is exhausted", async () => {
    const user = User.create({
      email: "user@example.com",
      password: "hashed-password-placeholder",
    });
    const context = makeContext(user, {
      changePassword: vi.fn().mockResolvedValue(user),
    });
    vi.mocked(context.rateLimiter.consume).mockResolvedValue({
      allowed: false,
      retryAfterMs: 1000,
    });

    await expect(
      Mutation.changePassword(undefined, { input }, context),
    ).rejects.toThrow();

    expect(context.accountService.changePassword).not.toHaveBeenCalled();
    expect(context.setAuthCookie).not.toHaveBeenCalled();
  });
});

describe("Mutation.deleteMyAccount", () => {
  it("requires an authenticated caller", async () => {
    await expect(
      Mutation.deleteMyAccount(
        undefined,
        { currentPassword: "current-secret" },
        makeContext(null),
      ),
    ).rejects.toThrow();
  });

  it("throttles on both the user and the ip before touching the password", async () => {
    const user = User.create({
      email: "user@example.com",
      password: "hashed-password-placeholder",
    });
    const context = makeContext(user, {
      deleteMyAccount: vi.fn().mockResolvedValue(user),
    });

    await Mutation.deleteMyAccount(
      undefined,
      { currentPassword: "current-secret" },
      context,
    );

    // Tight per source+account; only a loose ceiling per account, so a
    // stolen session elsewhere can't spend the owner's attempts.
    expect(context.rateLimiter.consume).toHaveBeenCalledWith(
      `deleteMyAccount:ip+user:127.0.0.1|${user.Id.toString()}`,
      AUTH_RATE_LIMIT,
      AUTH_RATE_WINDOW_MS,
    );
    expect(context.rateLimiter.consume).toHaveBeenCalledWith(
      `deleteMyAccount:user:${user.Id.toString()}`,
      AUTH_EMAIL_RATE_LIMIT,
      AUTH_RATE_WINDOW_MS,
    );
    expect(context.rateLimiter.consume).toHaveBeenCalledWith(
      "deleteMyAccount:ip:127.0.0.1",
      AUTH_RATE_LIMIT,
      AUTH_RATE_WINDOW_MS,
    );
  });

  it("rejects and never reaches the service once the limit is exhausted", async () => {
    const user = User.create({
      email: "user@example.com",
      password: "hashed-password-placeholder",
    });
    const context = makeContext(user, {
      deleteMyAccount: vi.fn().mockResolvedValue(user),
    });
    vi.mocked(context.rateLimiter.consume).mockResolvedValue({
      allowed: false,
      retryAfterMs: 1000,
    });

    await expect(
      Mutation.deleteMyAccount(
        undefined,
        { currentPassword: "current-secret" },
        context,
      ),
    ).rejects.toThrow();

    expect(context.accountService.deleteMyAccount).not.toHaveBeenCalled();
    expect(context.clearAuthCookie).not.toHaveBeenCalled();
  });
});

describe("Mutation.updateProfile", () => {
  it("requires an authenticated caller", async () => {
    await expect(
      Mutation.updateProfile(
        undefined,
        { input: { displayName: "Ada" } },
        makeContext(null),
      ),
      // toGraphQLError has already mapped the guard's AuthenticationError to
      // an UNAUTHENTICATED GraphQLError by the time it surfaces here, same as
      // every other resolver test in this file.
    ).rejects.toThrow();
  });

  it("forwards only the fields the client actually sent", async () => {
    const user = User.create({
      email: "user@example.com",
      password: "hashed-password-placeholder",
    });
    const context = makeContext(user, {
      updateProfile: vi.fn().mockResolvedValue(user),
    });

    await Mutation.updateProfile(
      undefined,
      { input: { displayName: "Ada" } },
      context,
    );

    expect(context.accountService.updateProfile).toHaveBeenCalledWith(
      user.Id.toString(),
      { displayName: "Ada" },
    );
  });

  // UpdateProfileInput carries no avatarUrl, so the schema already refuses
  // one — but a resolver is reachable from anything that constructs args by
  // hand, and this field is the one that later drives an unlink (see
  // AccountService.updateProfile). Never forwarding it keeps that true
  // independently of the SDL.
  it("never forwards an avatarUrl, even if one is supplied", async () => {
    const user = User.create({
      email: "user@example.com",
      password: "hashed-password-placeholder",
    });
    const context = makeContext(user, {
      updateProfile: vi.fn().mockResolvedValue(user),
    });

    await Mutation.updateProfile(
      undefined,
      {
        input: {
          displayName: "Ada",
          avatarUrl: "/uploads/someone-elses-entity/portrait.png",
        },
      } as Parameters<typeof Mutation.updateProfile>[1],
      context,
    );

    expect(context.accountService.updateProfile).toHaveBeenCalledWith(
      user.Id.toString(),
      { displayName: "Ada" },
    );
  });
});

describe("Mutation.uploadAvatar", () => {
  it("requires an authenticated caller", async () => {
    await expect(
      Mutation.uploadAvatar(undefined, { file: fakeFile }, makeContext(null)),
    ).rejects.toThrow();
  });

  it("saves the file and stores the returned url", async () => {
    const user = User.create({
      email: "user@example.com",
      password: "hashed-password-placeholder",
    });
    const context = makeContext(user, {
      updateProfile: vi.fn().mockResolvedValue(user),
    });

    await Mutation.uploadAvatar(undefined, { file: fakeFile }, context);

    expect(context.imageStorage.save).toHaveBeenCalledWith(
      user.Id.toString(),
      fakeFile,
    );
    expect(context.accountService.updateProfile).toHaveBeenCalledWith(
      user.Id.toString(),
      { avatarUrl: "/uploads/user/new.png" },
    );
  });

  it("has no previous file to clean up on a first upload", async () => {
    const user = User.create({
      email: "user@example.com",
      password: "hashed-password-placeholder",
    });
    const context = makeContext(user, {
      updateProfile: vi.fn().mockResolvedValue(user),
    });

    await Mutation.uploadAvatar(undefined, { file: fakeFile }, context);

    expect(context.imageStorage.delete).not.toHaveBeenCalled();
  });

  // Deleting before the row points at the new file would leave the account
  // showing a broken avatar if the write then failed.
  it("keeps the old file and removes the new one when the write fails", async () => {
    const user = User.create({
      email: "user@example.com",
      password: "hashed-password-placeholder",
      avatarUrl: "/uploads/user/old.png",
    });
    const context = makeContext(user, {
      updateProfile: vi.fn().mockRejectedValue(new Error("write failed")),
    });

    await expect(
      Mutation.uploadAvatar(undefined, { file: fakeFile }, context),
    ).rejects.toThrow();

    expect(context.imageStorage.delete).not.toHaveBeenCalledWith(
      "/uploads/user/old.png",
    );
    // The upload nothing will ever reference.
    expect(context.imageStorage.delete).toHaveBeenCalledWith(
      "/uploads/user/new.png",
    );
  });

  it("removes the previous file once the new url is committed", async () => {
    const user = User.create({
      email: "user@example.com",
      password: "hashed-password-placeholder",
    });
    const oldUrl = `/uploads/${user.Id.toString()}/old.png`;
    user.changeProfile({ avatarUrl: oldUrl });
    const context = makeContext(user, {
      updateProfile: vi.fn().mockResolvedValue(user),
    });

    await Mutation.uploadAvatar(undefined, { file: fakeFile }, context);

    expect(context.imageStorage.delete).toHaveBeenCalledWith(oldUrl);
  });

  // The delete is pinned to the account's own directory, so a row that ever
  // held another record's path cannot make replacing an avatar a delete of
  // that record's file.
  it("never deletes a previous file outside the account's own directory", async () => {
    const user = User.create({
      email: "user@example.com",
      password: "hashed-password-placeholder",
      avatarUrl: "/uploads/user/old.png",
    });
    const context = makeContext(user, {
      updateProfile: vi.fn().mockResolvedValue(user),
    });

    await Mutation.uploadAvatar(undefined, { file: fakeFile }, context);

    expect(context.imageStorage.delete).not.toHaveBeenCalledWith(
      "/uploads/user/old.png",
    );
  });
});

describe("avatar file cleanup is best effort", () => {
  function userWithAvatar() {
    const user = User.create({
      email: "user@example.com",
      password: "hashed-password-placeholder",
    });
    const oldUrl = `/uploads/${user.Id.toString()}/old.png`;
    user.changeProfile({ avatarUrl: oldUrl });
    return { user, oldUrl };
  }

  it("uploadAvatar succeeds and keeps the new file when the old delete fails", async () => {
    const { user, oldUrl } = userWithAvatar();
    const remove = vi.fn().mockRejectedValue(new Error("EACCES"));
    const context = makeContext(
      user,
      { updateProfile: vi.fn().mockResolvedValue(user) },
      undefined,
      { delete: remove },
    );
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});

    await expect(
      Mutation.uploadAvatar(undefined, { file: fakeFile }, context),
    ).resolves.toBe(user);
    expect(remove).toHaveBeenCalledWith(oldUrl);
    expect(remove).not.toHaveBeenCalledWith("/uploads/user/new.png");
    errorSpy.mockRestore();
  });

  it("removeAvatar succeeds when deleting the file fails", async () => {
    const { user } = userWithAvatar();
    const context = makeContext(
      user,
      { updateProfile: vi.fn().mockResolvedValue(user) },
      undefined,
      { delete: vi.fn().mockRejectedValue(new Error("EIO")) },
    );
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});

    await expect(
      Mutation.removeAvatar(undefined, undefined, context),
    ).resolves.toBe(user);
    errorSpy.mockRestore();
  });
});

describe("Mutation.removeAvatar", () => {
  it("clears the field and deletes the stored file", async () => {
    const user = User.create({
      email: "user@example.com",
      password: "hashed-password-placeholder",
    });
    const oldUrl = `/uploads/${user.Id.toString()}/old.png`;
    user.changeProfile({ avatarUrl: oldUrl });
    const context = makeContext(user, {
      updateProfile: vi.fn().mockResolvedValue(user),
    });

    await Mutation.removeAvatar(undefined, undefined, context);

    expect(context.accountService.updateProfile).toHaveBeenCalledWith(
      user.Id.toString(),
      { avatarUrl: null },
    );
    expect(context.imageStorage.delete).toHaveBeenCalledWith(oldUrl);
  });
});

describe("API tokens on credential-changing mutations", () => {
  function tokenContext(accountService: Record<string, unknown>) {
    const user = User.create({
      email: "user@example.com",
      password: "hashed-password-placeholder",
    });
    const context = makeContext(
      user,
      accountService as Partial<GraphQLContext["accountService"]>,
    );
    (context as { tokenKind: string }).tokenKind = "API_TOKEN";
    return context;
  }

  it("changePassword rejects an API token before touching the service", async () => {
    const changePassword = vi.fn();
    const context = tokenContext({ changePassword });

    await expect(
      Mutation.changePassword(undefined, { input }, context),
    ).rejects.toThrow();

    expect(changePassword).not.toHaveBeenCalled();
    expect(context.setAuthCookie).not.toHaveBeenCalled();
  });

  it("requestEmailChange rejects an API token", async () => {
    const requestEmailChange = vi.fn();
    const context = tokenContext({ requestEmailChange });

    await expect(
      Mutation.requestEmailChange(
        undefined,
        { newEmail: "new@example.com", currentPassword: "x" },
        context,
      ),
    ).rejects.toThrow();

    expect(requestEmailChange).not.toHaveBeenCalled();
  });

  it("deleteMyAccount rejects an API token", async () => {
    const deleteMyAccount = vi.fn();
    const context = tokenContext({ deleteMyAccount });

    await expect(
      Mutation.deleteMyAccount(undefined, { currentPassword: "x" }, context),
    ).rejects.toThrow();

    expect(deleteMyAccount).not.toHaveBeenCalled();
  });
});

// Every current-password check spends one shared per-account budget, so a
// stolen session cannot multiply its guesses by spreading them across the
// endpoints that verify a password.
describe("shared re-authentication budget", () => {
  const user = User.create({
    email: "user@example.com",
    password: "hashed-password-placeholder",
  });
  const calls: Array<[string, (context: GraphQLContext) => Promise<unknown>]> =
    [
      [
        "changePassword",
        (context) => Mutation.changePassword(undefined, { input }, context),
      ],
      [
        "requestEmailChange",
        (context) =>
          Mutation.requestEmailChange(
            undefined,
            { newEmail: "new@example.com", currentPassword: "pw" },
            context,
          ),
      ],
      [
        "deleteMyAccount",
        (context) =>
          Mutation.deleteMyAccount(
            undefined,
            { currentPassword: "pw" },
            context,
          ),
      ],
    ];

  for (const [name, call] of calls) {
    it(`${name} consumes the shared reauth buckets`, async () => {
      const context = makeContext(user, {
        changePassword: vi.fn().mockResolvedValue(user),
        requestEmailChange: vi.fn().mockResolvedValue(undefined),
        deleteMyAccount: vi.fn().mockResolvedValue(user),
      });

      await call(context);

      expect(context.rateLimiter.consume).toHaveBeenCalledWith(
        `reauth:user:${user.Id.toString()}`,
        AUTH_EMAIL_RATE_LIMIT,
        AUTH_RATE_WINDOW_MS,
      );
      expect(context.rateLimiter.consume).toHaveBeenCalledWith(
        `reauth:ip+user:127.0.0.1|${user.Id.toString()}`,
        AUTH_RATE_LIMIT,
        AUTH_RATE_WINDOW_MS,
      );
    });
  }
});
