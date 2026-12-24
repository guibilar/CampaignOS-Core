import type { GraphQLContext } from "../../../../graphql/context";
import { toGraphQLError } from "../../../../graphql/errors";
import { publishSessionsRevoked } from "../../../../graphql/liveOperations";
import { AUTH_RATE_LIMIT, AUTH_RATE_WINDOW_MS } from "../../../../config/env";
import { requireWithinRateLimit } from "../../../../graphql/rateLimitGuard";
import { ValidationError } from "@campaignos/domain";

export const Mutation = {
  requestPasswordReset: async (
    _parent: unknown,
    args: { email: string },
    context: GraphQLContext,
  ) => {
    try {
      // Each request sends an email and reissues the account's active
      // token, so an unthrottled caller can both spam an inbox and keep
      // invalidating the link its owner is trying to use.
      const email = args.email.trim().toLowerCase();
      // User.normalizeEmail's cap, checked before the limiter keys on it.
      if (email.length > 255) {
        throw new ValidationError("Email cannot exceed 255 characters.");
      }

      await requireWithinRateLimit(context, [
        {
          scope: "passwordReset:ip",
          value: context.clientIp,
          limit: AUTH_RATE_LIMIT,
          windowMs: AUTH_RATE_WINDOW_MS,
        },
        {
          scope: "passwordReset:email",
          value: email,
          limit: AUTH_RATE_LIMIT,
          windowMs: AUTH_RATE_WINDOW_MS,
        },
      ]);

      await context.passwordResetService.requestReset(args.email);
      return true;
    } catch (error) {
      toGraphQLError(error);
    }
  },

  resetPassword: async (
    _parent: unknown,
    args: { token: string; newPassword: string },
    context: GraphQLContext,
  ) => {
    try {
      // Unauthenticated, and the token is the entire credential. 32 random
      // bytes make guessing infeasible on its own, so this is not what
      // stands between an attacker and an account — but it is the only
      // thing bounding how many attempts they get, and there is no lockout
      // or counter on this path the way there is on login.
      await requireWithinRateLimit(context, [
        {
          scope: "resetPassword:ip",
          value: context.clientIp,
          limit: AUTH_RATE_LIMIT,
          windowMs: AUTH_RATE_WINDOW_MS,
        },
      ]);

      const userId = await context.passwordResetService.resetPassword(
        args.token,
        args.newPassword,
      );
      publishSessionsRevoked(context, userId);
      return true;
    } catch (error) {
      toGraphQLError(error);
    }
  },
};
