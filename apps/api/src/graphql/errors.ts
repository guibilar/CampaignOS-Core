import { GraphQLError } from "graphql";
import { maskError as defaultMaskError } from "graphql-yoga";
import {
  AuthenticationError,
  ForbiddenError,
  NotFoundError,
  RateLimitError,
  ValidationError,
} from "@campaignos/domain";

/**
 * The single table mapping a domain error class to its transport code.
 *
 * Non-throwing, so both the per-resolver `toGraphQLError` and the server-wide
 * mask below read from one place rather than two ladders that can disagree.
 */
export function domainErrorExtensions(
  error: unknown,
): Record<string, unknown> | null {
  if (error instanceof NotFoundError) {
    return { code: "NOT_FOUND" };
  }

  if (error instanceof ValidationError) {
    return { code: "BAD_USER_INPUT" };
  }

  if (error instanceof AuthenticationError) {
    return { code: "UNAUTHENTICATED" };
  }

  if (error instanceof ForbiddenError) {
    return { code: "FORBIDDEN" };
  }

  // Its own code rather than BAD_USER_INPUT: the input was fine, there was
  // just too much of it, and a client that wants to back off needs to be
  // able to tell the two apart.
  if (error instanceof RateLimitError) {
    return { code: "TOO_MANY_REQUESTS", retryAfterMs: error.retryAfterMs };
  }

  return null;
}

export function toGraphQLError(error: unknown): never {
  const extensions = domainErrorExtensions(error);

  if (extensions) {
    throw new GraphQLError((error as Error).message, { extensions });
  }

  throw error;
}

/**
 * Walks to the error at the bottom of the `originalError` chain.
 *
 * graphql-js wraps a resolver throw in a *located* error carrying the thrown
 * value as `originalError`, and a resolver that mapped its own error first
 * (the `toGraphQLError` convention) produces two links. The bounded loop is a
 * cycle guard, not an expected depth.
 */
function innermostError(error: unknown): unknown {
  let current = error;

  for (let depth = 0; depth < 10; depth++) {
    if (!current || typeof current !== "object") {
      return current;
    }

    const next = (current as { originalError?: unknown }).originalError;

    if (next == null || next === current) {
      return current;
    }

    current = next;
  }

  return current;
}

/**
 * Duck-typed rather than `instanceof GraphQLError`.
 *
 * graphql ships dual CJS/ESM builds, and this repo's loaders do not always
 * agree on which one a given module gets — so a class-identity check can
 * silently return false for a genuine GraphQLError built by the other copy.
 * That is precisely the failure this module exists to prevent: an error that
 * looks unrecognised gets masked into "Unexpected error.".
 */
function isGraphQLErrorLike(value: unknown): boolean {
  return (
    !!value &&
    typeof value === "object" &&
    (value as Error).name === "GraphQLError"
  );
}

/**
 * Server-wide error mask: maps domain errors to their codes wherever they are
 * thrown, including from resolvers that do not wrap themselves.
 *
 * Registered once in `server.ts` because the per-resolver
 * `try/catch → toGraphQLError` convention is not enforceable. Six *field*
 * resolvers called guards outside any try/catch, so envelop's default mask
 * replaced their `ForbiddenError` with "Unexpected error." — a 403 rendered as
 * a 500, for the client and for monitoring alike.
 *
 * The existing try/catch blocks stay correct and are now belt-and-braces: they
 * throw a `GraphQLError`, which yoga's default already passes through
 * untouched. Removing them is safe but is churn for another change.
 *
 * `nodes`/`path`/`positions` are carried over from the wrapper so the mapped
 * error still points at the field that raised it.
 */
export function maskDomainError(
  error: unknown,
  message: string,
  isDev?: boolean,
): Error {
  const original = innermostError(error);
  const extensions = domainErrorExtensions(original);

  if (extensions) {
    const wrapper = error as Partial<GraphQLError>;

    return new GraphQLError((original as Error).message, {
      nodes: wrapper.nodes,
      source: wrapper.source,
      positions: wrapper.positions,
      path: wrapper.path,
      extensions,
    });
  }

  // Already shaped deliberately — a resolver's own try/catch, or a validation
  // error graphql-js raised. Passed through rather than masked, matching what
  // yoga's default does for the same case, but decided here so the outcome
  // does not depend on which copy of `graphql` constructed it.
  if (isGraphQLErrorLike(original)) {
    return error as Error;
  }

  return defaultMaskError(error, message, isDev);
}
