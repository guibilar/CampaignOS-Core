import { isUploadOwnedBy } from "@campaignos/domain";
import type { GraphQLContext } from "../../../../graphql/context";
import { toGraphQLError } from "../../../../graphql/errors";
import { publishSessionsRevoked } from "../../../../graphql/liveOperations";
import {
  reauthRateLimitBuckets,
  requireWithinRateLimit,
  requireWithinUploadRateLimit,
} from "../../../../graphql/rateLimitGuard";
import {
  AUTH_EMAIL_RATE_LIMIT,
  AUTH_RATE_LIMIT,
  AUTH_RATE_WINDOW_MS,
  EMAIL_RATE_LIMIT,
  EMAIL_RATE_WINDOW_MS,
} from "../../../../config/env";
import {
  requireUnrestrictedCredential,
  requirePasswordSession,
  requireSysAdmin,
} from "../../../auth/graphql/guards";

// Best effort: the profile row has already moved off this file, so a failed
// unlink must not turn a change that committed into an error the user sees.
async function deleteReplacedAvatar(
  context: GraphQLContext,
  url: string,
): Promise<void> {
  try {
    await context.imageStorage.delete(url);
  } catch (error) {
    console.error("[account] couldn't delete a replaced avatar", error);
  }
}

export const Mutation = {
  changePassword: async (
    _parent: unknown,
    args: { input: { currentPassword: string; newPassword: string } },
    context: GraphQLContext,
  ) => {
    try {
      // A password session, not any session: this mints a fresh full-session
      // JWT (and cookie) for the caller, so an API token must not be able to
      // trade itself for one — tokens narrow the owner's access and must not
      // reach anything that widens it (see requirePasswordSession).
      const currentUser = requirePasswordSession(context);

      // Verifying currentPassword makes this a credential-checking endpoint, so
      // a stolen session could otherwise brute-force the real password here at
      // will. Throttle it the same way login is: per source+account, per
      // source, and a loose per-account ceiling.
      await requireWithinRateLimit(context, [
        {
          // Tight budget per (source, account): a stolen session guessing
          // from one place spends only its own share, and cannot exhaust
          // the real owner's attempts from theirs. clientIp is
          // server-derived and can't contain the separator.
          scope: "changePassword:ip+user",
          value: `${context.clientIp}|${currentUser.Id.toString()}`,
          limit: AUTH_RATE_LIMIT,
          windowMs: AUTH_RATE_WINDOW_MS,
        },
        {
          // Loose per-account ceiling, as login:email: bounds a guessing run
          // spread across many sources without reaching an honest owner.
          scope: "changePassword:user",
          value: currentUser.Id.toString(),
          limit: AUTH_EMAIL_RATE_LIMIT,
          windowMs: AUTH_RATE_WINDOW_MS,
        },
        {
          scope: "changePassword:ip",
          value: context.clientIp,
          limit: AUTH_RATE_LIMIT,
          windowMs: AUTH_RATE_WINDOW_MS,
        },
        ...reauthRateLimitBuckets(context, currentUser.Id.toString()),
      ]);

      const user = await context.accountService.changePassword(
        currentUser.Id.toString(),
        args.input.currentPassword,
        args.input.newPassword,
      );

      // The change just invalidated every token issued before this second,
      // including the one that authenticated this request. Re-issue so the
      // caller stays signed in here while every other device is logged out.
      const token = context.authenticationService.issueToken(user);
      context.setAuthCookie(token);
      publishSessionsRevoked(context, currentUser.Id.toString());

      return { token, user };
    } catch (error) {
      toGraphQLError(error);
    }
  },

  // No avatarUrl, by design — see the note on UpdateProfileInput in the SDL.
  // The avatar is written only by uploadAvatar/removeAvatar below, from a path
  // this server just produced, because both of them delete the file the
  // previous value named.
  updateProfile: async (
    _parent: unknown,
    args: { input: { displayName?: string | null } },
    context: GraphQLContext,
  ) => {
    try {
      const currentUser = requireUnrestrictedCredential(context);

      // A key the client didn't send must stay untouched, so only forward
      // the ones actually present. displayName is non-nullable in the
      // domain, so an explicit null is treated as "not provided".
      return await context.accountService.updateProfile(
        currentUser.Id.toString(),
        {
          ...(args.input.displayName != null
            ? { displayName: args.input.displayName }
            : {}),
        },
      );
    } catch (error) {
      toGraphQLError(error);
    }
  },

  requestEmailChange: async (
    _parent: unknown,
    args: { newEmail: string; currentPassword: string },
    context: GraphQLContext,
  ) => {
    try {
      // Credential-changing and password-gated, like changePassword: a token
      // handed to third-party software has no business starting an
      // email-address takeover, so it needs a password session.
      const currentUser = requirePasswordSession(context);

      // The most exposed of the three mail paths: available to any
      // authenticated user, and the address it sends to is chosen per call,
      // so an ordinary account can point it at anyone's inbox.
      await requireWithinRateLimit(context, [
        {
          scope: "emailChange:user",
          value: currentUser.Id.toString(),
          limit: EMAIL_RATE_LIMIT,
          windowMs: EMAIL_RATE_WINDOW_MS,
        },
        {
          scope: "emailChange:ip",
          value: context.clientIp,
          limit: EMAIL_RATE_LIMIT,
          windowMs: EMAIL_RATE_WINDOW_MS,
        },
        ...reauthRateLimitBuckets(context, currentUser.Id.toString()),
      ]);

      await context.accountService.requestEmailChange(
        currentUser.Id.toString(),
        args.newEmail,
        args.currentPassword,
      );
      return true;
    } catch (error) {
      toGraphQLError(error);
    }
  },

  // Deliberately no guard: the token is the credential, the same contract
  // resetPassword has. Documented in the SDL so it doesn't read as an
  // oversight against the "every resolver names a guard" rule.
  confirmEmailChange: async (
    _parent: unknown,
    args: { token: string },
    context: GraphQLContext,
  ) => {
    try {
      // Unauthenticated and token-consuming, exactly like resetPassword —
      // and with the same absence of any lockout or attempt counter behind
      // it, so this is the only bound on how many guesses a caller gets.
      await requireWithinRateLimit(context, [
        {
          scope: "confirmEmailChange:ip",
          value: context.clientIp,
          limit: AUTH_RATE_LIMIT,
          windowMs: AUTH_RATE_WINDOW_MS,
        },
      ]);

      const userId = await context.accountService.confirmEmailChange(
        args.token,
      );
      publishSessionsRevoked(context, userId);
      return true;
    } catch (error) {
      toGraphQLError(error);
    }
  },

  uploadAvatar: async (
    _parent: unknown,
    args: { file: File },
    context: GraphQLContext,
  ) => {
    try {
      const currentUser = requireUnrestrictedCredential(context);
      await requireWithinUploadRateLimit(context, currentUser.Id.toString());
      const previousUrl = currentUser.AvatarUrl;

      // Namespaced by user id, matching how attachments are namespaced by
      // note id, so one user's uploads can't collide with another's.
      const user = await context.imageStorage.saveAndCommit(
        currentUser.Id.toString(),
        args.file,
        (url) =>
          context.accountService.updateProfile(currentUser.Id.toString(), {
            avatarUrl: url,
          }),
      );

      // Only after the row points at the new file. Deleting first would
      // leave the account with a broken avatar if the write then failed.
      // Pinned to this account's own directory, like updateProfile's check.
      if (
        previousUrl &&
        isUploadOwnedBy(previousUrl, currentUser.Id.toString())
      ) {
        await deleteReplacedAvatar(context, previousUrl);
      }

      return user;
    } catch (error) {
      toGraphQLError(error);
    }
  },

  removeAvatar: async (
    _parent: unknown,
    _args: unknown,
    context: GraphQLContext,
  ) => {
    try {
      const currentUser = requireUnrestrictedCredential(context);
      const previousUrl = currentUser.AvatarUrl;

      const user = await context.accountService.updateProfile(
        currentUser.Id.toString(),
        { avatarUrl: null },
      );

      if (
        previousUrl &&
        isUploadOwnedBy(previousUrl, currentUser.Id.toString())
      ) {
        await deleteReplacedAvatar(context, previousUrl);
      }

      return user;
    } catch (error) {
      toGraphQLError(error);
    }
  },

  deleteMyAccount: async (
    _parent: unknown,
    args: { currentPassword: string },
    context: GraphQLContext,
  ) => {
    try {
      // Irreversible account erasure; password-session only, so a (possibly
      // READ_WRITE) API token can never be used to delete its owner.
      const currentUser = requirePasswordSession(context);

      // Also gated on currentPassword, so the same brute-force reasoning as
      // changePassword applies: a stolen session must not get unlimited guesses
      // at the password that stands between it and erasing the account.
      await requireWithinRateLimit(context, [
        {
          // Tight budget per (source, account): a stolen session guessing
          // from one place spends only its own share, and cannot exhaust
          // the real owner's attempts from theirs. clientIp is
          // server-derived and can't contain the separator.
          scope: "deleteMyAccount:ip+user",
          value: `${context.clientIp}|${currentUser.Id.toString()}`,
          limit: AUTH_RATE_LIMIT,
          windowMs: AUTH_RATE_WINDOW_MS,
        },
        {
          // Loose per-account ceiling, as login:email: bounds a guessing run
          // spread across many sources without reaching an honest owner.
          scope: "deleteMyAccount:user",
          value: currentUser.Id.toString(),
          limit: AUTH_EMAIL_RATE_LIMIT,
          windowMs: AUTH_RATE_WINDOW_MS,
        },
        {
          scope: "deleteMyAccount:ip",
          value: context.clientIp,
          limit: AUTH_RATE_LIMIT,
          windowMs: AUTH_RATE_WINDOW_MS,
        },
        ...reauthRateLimitBuckets(context, currentUser.Id.toString()),
      ]);

      await context.accountService.deleteMyAccount(
        currentUser.Id.toString(),
        args.currentPassword,
        context.clientIp,
      );

      // The account is gone; drop the cookie rather than leaving the
      // browser holding a token that will now be rejected anyway.
      context.clearAuthCookie();
      publishSessionsRevoked(context, currentUser.Id.toString());
      return true;
    } catch (error) {
      toGraphQLError(error);
    }
  },

  deleteUser: async (
    _parent: unknown,
    args: { userId: string },
    context: GraphQLContext,
  ) => {
    try {
      const currentUser = requireSysAdmin(context);
      await context.accountService.deleteUser(
        args.userId,
        currentUser.Id.toString(),
        context.clientIp,
      );
      publishSessionsRevoked(context, args.userId);
      return true;
    } catch (error) {
      toGraphQLError(error);
    }
  },
};
