import type { CombinedError } from "urql";

/** Shown when the request never got an answer from the API at all. */
export const UNREACHABLE_SERVER_MESSAGE = "Couldn't reach the server.";

/**
 * The message to show for a failed operation.
 *
 * The server's own message when it gave one — those are written for people.
 * urql's `CombinedError.message` is not: it prefixes the transport
 * ("[Network] Failed to fetch", "[GraphQL] …"), so it is never shown as is. A
 * request that got no answer gets one plain line. Failing both, the message
 * with urql's bracketed prefix removed, or undefined when there is nothing
 * left, so the call site's own "Couldn't …" fallback renders.
 */
export function formatGraphQLError(
  error: CombinedError | undefined,
): string | undefined {
  if (!error) {
    return undefined;
  }
  const serverMessage = error.graphQLErrors?.[0]?.message;
  if (serverMessage) {
    return serverMessage;
  }
  if (error.networkError) {
    return UNREACHABLE_SERVER_MESSAGE;
  }
  const bare = error.message?.replace(/^\[(?:GraphQL|Network)\]\s*/, "").trim();
  return bare ? bare : undefined;
}
