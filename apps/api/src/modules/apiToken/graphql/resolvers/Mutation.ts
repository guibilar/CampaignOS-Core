import { ApiTokenScope, NotFoundError } from "@campaignos/domain";
import type { GraphQLContext } from "../../../../graphql/context";
import { toGraphQLError } from "../../../../graphql/errors";
import { publishSessionsRevoked } from "../../../../graphql/liveOperations";
import {
  reauthRateLimitBuckets,
  requireWithinRateLimit,
} from "../../../../graphql/rateLimitGuard";
import {
  API_TOKEN_RATE_LIMIT,
  API_TOKEN_RATE_WINDOW_MS,
} from "../../../../config/env";
import { requireCurrentUser } from "../../../auth/graphql/guards";
import { requirePasswordSession } from "../../graphql/guards";
import { ApiTokenService } from "../../application/ApiTokenService";

export interface CreateApiTokenInput {
  name: string;
  scope: ApiTokenScope;
  campaignIds?: string[] | null;
  expiresAt?: string | null;
  currentPassword: string;
}

export const Mutation = {
  createApiToken: async (
    _parent: unknown,
    args: { input: CreateApiTokenInput },
    context: GraphQLContext,
  ) => {
    try {
      const currentUser = requirePasswordSession(context);

      // A long-lived credential is exactly what an attacker who has borrowed
      // a session wants to leave behind, and minting one is silent — no
      // email goes out the way an invite or a password reset does. Capped
      // per user and per IP so a stolen cookie cannot quietly seed dozens.
      await requireWithinRateLimit(context, [
        {
          scope: "apiToken:user",
          value: currentUser.Id.toString(),
          limit: API_TOKEN_RATE_LIMIT,
          windowMs: API_TOKEN_RATE_WINDOW_MS,
        },
        {
          scope: "apiToken:ip",
          value: context.clientIp,
          limit: API_TOKEN_RATE_LIMIT,
          windowMs: API_TOKEN_RATE_WINDOW_MS,
        },
        ...reauthRateLimitBuckets(context, currentUser.Id.toString()),
      ]);

      // After the limiter, so this cannot be used to guess the password any
      // faster than the mint itself is allowed to run.
      await context.accountService.verifyCurrentPassword(
        currentUser.Id.toString(),
        args.input.currentPassword,
      );

      return await context.apiTokenService.createToken(
        currentUser.Id.toString(),
        {
          name: args.input.name,
          scope: args.input.scope,
          campaignIds: args.input.campaignIds ?? [],
          expiresAt: ApiTokenService.parseExpiry(args.input.expiresAt),
        },
        // As this request authenticated: a reset or ban since then refuses
        // the mint instead of racing past its own token revocation.
        currentUser.SessionsValidFrom,
      );
    } catch (error) {
      toGraphQLError(error);
    }
  },

  revokeApiToken: async (
    _parent: unknown,
    args: { id: string },
    context: GraphQLContext,
  ) => {
    try {
      // Deliberately requireCurrentUser, not requirePasswordSession: a client
      // that suspects its own token is compromised should be able to burn it
      // with that same token. Revocation only ever removes access.
      const currentUser = requireCurrentUser(context);

      // A token may burn itself and nothing else. Revoking the owner's other
      // tokens is managing the account's credentials, which is the owner's
      // call — otherwise one integration could cut off all the others. Same
      // NotFound the service gives for someone else's token, so the answer
      // does not confirm which of the owner's ids exist.
      if (context.tokenKind === "API_TOKEN" && args.id !== context.apiTokenId) {
        throw new NotFoundError("API token not found.");
      }

      await context.apiTokenService.revokeToken(
        currentUser.Id.toString(),
        args.id,
      );
      // A subscription riding the token closes now. The owner's other
      // sockets are re-checked too and survive: their credential is not this
      // token.
      publishSessionsRevoked(context, currentUser.Id.toString());

      return true;
    } catch (error) {
      toGraphQLError(error);
    }
  },

  revokeApiTokensForClient: async (
    _parent: unknown,
    args: { clientId: string },
    context: GraphQLContext,
  ) => {
    try {
      // A password session: revoking the owner's *other* credentials is
      // managing the account, which revokeApiToken already refuses a token.
      const currentUser = requirePasswordSession(context);

      const count = await context.apiTokenService.revokeMyTokensForClient(
        currentUser.Id.toString(),
        args.clientId,
      );
      // Sockets riding a token just revoked close now.
      publishSessionsRevoked(context, currentUser.Id.toString());

      return count;
    } catch (error) {
      toGraphQLError(error);
    }
  },

  revokeAllApiTokens: async (
    _parent: unknown,
    _args: unknown,
    context: GraphQLContext,
  ) => {
    try {
      const currentUser = requirePasswordSession(context);

      const count = await context.apiTokenService.revokeAllMyTokens(
        currentUser.Id.toString(),
      );
      publishSessionsRevoked(context, currentUser.Id.toString());

      return count;
    } catch (error) {
      toGraphQLError(error);
    }
  },
};
