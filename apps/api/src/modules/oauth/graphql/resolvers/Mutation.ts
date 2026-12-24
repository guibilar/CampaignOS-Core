import { ApiTokenScope } from "@campaignos/domain";

import { GraphQLContext } from "../../../../graphql/context";
import { toGraphQLError } from "../../../../graphql/errors";
import { requirePasswordSession } from "../../../auth/graphql/guards";
import {
  reauthRateLimitBuckets,
  requireWithinRateLimit,
} from "../../../../graphql/rateLimitGuard";
import {
  API_TOKEN_RATE_LIMIT,
  API_TOKEN_RATE_WINDOW_MS,
} from "../../../../config/env";
import { oauthService } from "../../../../graphql/oauthInstance";
import { mcpResourceIdentifier } from "../../../../graphql/oauthHandler";

export interface ApproveInput {
  clientId: string;
  redirectUri: string;
  codeChallenge: string;
  codeChallengeMethod: string;
  scope: ApiTokenScope;
  campaignIds?: string[] | null;
  state?: string | null;
  currentPassword: string;
}

export const Mutation = {
  approveOAuthAuthorization: async (
    _parent: unknown,
    args: { input: ApproveInput },
    context: GraphQLContext,
  ) => {
    // toGraphQLError for the same reason as every other module: the guard
    // below throws a ForbiddenError for an API-token caller, and unmapped it
    // reaches the browser as INTERNAL_SERVER_ERROR — the one case where the
    // user most needs to be told what actually happened.
    try {
      // A password-backed session, not merely a signed-in user. Granting a
      // third party standing access to an account is exactly the act an API
      // token must not be able to perform on its own behalf — the same
      // reasoning that keeps a token out of createApiToken and out of every
      // SysAdmin operation. Otherwise one leaked read-only token could mint a
      // read-write one by walking the OAuth flow against itself.
      const user = requirePasswordSession(context);

      // Every approval ends in a token, so it shares createApiToken's
      // buckets: otherwise one stolen cookie could loop approvals and mint
      // as many never-expiring tokens as the code exchange would redeem.
      await requireWithinRateLimit(context, [
        {
          scope: "apiToken:user",
          value: user.Id.toString(),
          limit: API_TOKEN_RATE_LIMIT,
          windowMs: API_TOKEN_RATE_WINDOW_MS,
        },
        {
          scope: "apiToken:ip",
          value: context.clientIp,
          limit: API_TOKEN_RATE_LIMIT,
          windowMs: API_TOKEN_RATE_WINDOW_MS,
        },
        ...reauthRateLimitBuckets(context, user.Id.toString()),
      ]);

      // Re-authentication, for the same reason as createApiToken.
      await context.accountService.verifyCurrentPassword(
        user.Id.toString(),
        args.input.currentPassword,
      );

      const { code } = await oauthService.approveAuthorization(
        user.Id.toString(),
        {
          clientId: args.input.clientId,
          redirectUri: args.input.redirectUri,
          codeChallenge: args.input.codeChallenge,
          codeChallengeMethod: args.input.codeChallengeMethod,
          scope: args.input.scope,
          campaignIds: args.input.campaignIds ?? [],
          resource: mcpResourceIdentifier(),
        },
      );

      const target = new URL(args.input.redirectUri);

      target.searchParams.set("code", code);

      // Echoed back untouched. It is the client's own CSRF defence for this
      // flow and the only thing that lets it match a response to the request
      // it sent.
      if (args.input.state) {
        target.searchParams.set("state", args.input.state);
      }

      return target.toString();
    } catch (error) {
      toGraphQLError(error);
    }
  },
};
