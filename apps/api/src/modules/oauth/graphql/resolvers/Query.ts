import { GraphQLContext } from "../../../../graphql/context";
import { toGraphQLError } from "../../../../graphql/errors";
import { requireCurrentUser } from "../../../auth/graphql/guards";
import { oauthService } from "../../../../graphql/oauthInstance";

export const Query = {
  oauthConsentRequest: async (
    _parent: unknown,
    args: { clientId: string; redirectUri: string },
    context: GraphQLContext,
  ) => {
    // Every domain error raised below reaches the client through
    // toGraphQLError, like every other module's resolvers. Without it a
    // guard's AuthenticationError escapes as an unmapped throw and yoga
    // masks it as INTERNAL_SERVER_ERROR — the consent page would then show
    // "unexpected error" to a user whose session simply expired, instead of
    // sending them to sign in again.
    try {
      requireCurrentUser(context);

      const client = await oauthService.validateAuthorizationRequest(
        args.clientId,
        args.redirectUri,
      );

      return {
        clientId: client.Id.toString(),
        clientName: client.ClientName,
        redirectHost: new URL(args.redirectUri).host || args.redirectUri,
      };
    } catch (error) {
      toGraphQLError(error);
    }
  },
};
