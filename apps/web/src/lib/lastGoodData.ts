import type { CombinedError, Exchange, OperationResult } from "urql";
import { map, pipe, tap } from "wonka";

/** Codes that say "not now" rather than "not for you" or "not there". */
const TRANSIENT_CODES = new Set([
  "INTERNAL_SERVER_ERROR",
  "RATE_LIMITED",
  "SERVICE_UNAVAILABLE",
  "TOO_MANY_REQUESTS",
]);

/**
 * Whether a failed read says nothing about the data itself: the request got no
 * answer, or the server failed to produce one. An allow-list, so a refusal
 * (FORBIDDEN, NOT_FOUND, UNAUTHENTICATED, or a code added later) is never
 * mistaken for a blip and never leaves data on screen the viewer has lost.
 */
export function isTransientError(error: CombinedError | undefined): boolean {
  if (!error) {
    return false;
  }
  if (error.networkError) {
    return true;
  }
  const graphQLErrors = error.graphQLErrors ?? [];
  return (
    graphQLErrors.length > 0 &&
    graphQLErrors.every((graphQLError) => {
      const code = graphQLError.extensions?.code;
      return code === undefined || TRANSIENT_CODES.has(String(code));
    })
  );
}

/**
 * Keeps a query's last good answer beside the error when a re-read fails for a
 * transient reason.
 *
 * urql replaces `data` with undefined there. Every live ping and every
 * reconnect re-reads what is on screen, so one 502 turned the whole desktop
 * into "Campaign not found." (drafts included), dropped a Storyteller's write
 * controls, and showed a running fight as "No active combat". The error is
 * still delivered, so a surface that reports it still does.
 *
 * Held only while the query has a reader: the teardown drops it, so nothing
 * outlives the screen it was on. Sits outside `cacheExchange`, to see cached
 * answers too.
 */
export function lastGoodDataExchange(): Exchange {
  return ({ forward }) =>
    (operations$) => {
      const lastGood = new Map<number, unknown>();

      function withLastGood(result: OperationResult): OperationResult {
        const { operation, data, error } = result;
        if (operation.kind !== "query") {
          return result;
        }
        if (!error) {
          lastGood.set(operation.key, data);
          return result;
        }
        if (!isTransientError(error)) {
          lastGood.delete(operation.key);
          return result;
        }
        const kept = lastGood.get(operation.key);
        return kept ? { ...result, data: kept } : result;
      }

      return pipe(
        operations$,
        // Not mapExchange, whose onOperation is never told about teardowns.
        tap((operation) => {
          if (operation.kind === "teardown") {
            lastGood.delete(operation.key);
          }
        }),
        forward,
        map(withLastGood),
      );
    };
}
