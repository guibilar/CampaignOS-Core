import {
  GraphQLError,
  Kind,
  OperationTypeNode,
  getOperationAST,
  type OperationDefinitionNode,
} from "graphql";
import type { Plugin } from "graphql-yoga";
import { ApiTokenScope } from "@campaignos/domain";

import type { GraphQLContext } from "./context";

/**
 * Refuses every mutation when the request authenticated with a READ_ONLY API
 * token.
 *
 * Enforced at the transport rather than per-resolver on purpose. There are
 * upwards of sixty mutations across two dozen modules and the set grows every
 * week; a guard call at each of them is a rule that only holds until somebody
 * adds the sixty-first and forgets. Here it holds for anything that is a
 * mutation, including the ones nobody has written yet.
 *
 * It also naturally covers the upload mutations, which are the reason a
 * read-only token has to mean read-only in the first place: uploadEntityImage
 * and uploadNoteAttachment write campaign content just as much as
 * createEntity does.
 *
 * Subscriptions are untouched — they read. They go through envelop's
 * onSubscribe rather than onExecute anyway, so a mutation cannot reach the
 * server disguised as one.
 */
// The one mutation a read-only token may run: revoking itself (the resolver
// holds a token to its own id). A credential the holder suspects is
// compromised has to be burnable with that credential, read-only or not.
// Every root field must be revokeApiToken — a document pairing it with any
// other mutation is refused whole.
function isSelfRevocation(operation: OperationDefinitionNode): boolean {
  const fields = operation.selectionSet.selections;

  return (
    fields.length > 0 &&
    fields.every(
      (selection) =>
        selection.kind === Kind.FIELD &&
        (selection.name.value === "revokeApiToken" ||
          selection.name.value === "__typename"),
    ) &&
    fields.some(
      (selection) =>
        selection.kind === Kind.FIELD &&
        selection.name.value === "revokeApiToken",
    )
  );
}

export function useApiTokenScope(): Plugin {
  return {
    onExecute({ args }) {
      const context = args.contextValue as GraphQLContext | undefined;
      const tokenScope = context?.tokenScope;

      if (!tokenScope || tokenScope.scope !== ApiTokenScope.READ_ONLY) {
        return;
      }

      // getOperationAST, rather than scanning definitions by hand: a document
      // may carry several operations with the request naming which one, and
      // picking the wrong one here would either refuse a legitimate query or
      // — much worse — wave a mutation through because the first definition
      // in the document happened to be a query.
      const operation = getOperationAST(args.document, args.operationName);

      if (
        operation?.operation === OperationTypeNode.MUTATION &&
        !isSelfRevocation(operation)
      ) {
        throw new GraphQLError(
          "This API token is read-only and cannot perform mutations.",
          { extensions: { code: "FORBIDDEN" } },
        );
      }
    },
  };
}
