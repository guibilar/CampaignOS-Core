import type { GraphQLContext } from "../../../../graphql/context";
import { toGraphQLError } from "../../../../graphql/errors";
import { requireUnrestrictedCredential } from "../../../auth/graphql/guards";

export const Query = {
  myApiTokens: async (
    _parent: unknown,
    _args: unknown,
    context: GraphQLContext,
  ) => {
    try {
      // The owner's whole credential list is account-level, not something a
      // token scoped to one campaign has any business reading.
      const currentUser = requireUnrestrictedCredential(context);

      return await context.apiTokenService.listMyTokens(
        currentUser.Id.toString(),
      );
    } catch (error) {
      toGraphQLError(error);
    }
  },
};
