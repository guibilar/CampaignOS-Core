import { describe, expect, it } from "vitest";
import { GraphQLError } from "graphql";
import {
  AuthenticationError,
  ForbiddenError,
  NotFoundError,
  RateLimitError,
  ValidationError,
} from "@campaignos/domain";

import { maskDomainError, toGraphQLError } from "./errors";

/**
 * The mask is what makes the "domain errors carry their code" property hold
 * for resolvers that do not wrap themselves. Before it, a guard called from a
 * field resolver outside a try/catch came back as "Unexpected error." with an
 * INTERNAL_SERVER_ERROR code — a 403 that looked like a crash.
 *
 * yoga hands the mask its own GraphQLError wrapper with the thrown error on
 * `originalError`, so that shape is what these assert against.
 */
function wrapped(original: Error): GraphQLError {
  return new GraphQLError(original.message, {
    originalError: original,
    path: ["note", "parent"],
  });
}

describe("maskDomainError", () => {
  it.each([
    [new ForbiddenError("Nope."), "FORBIDDEN"],
    [new NotFoundError("Gone."), "NOT_FOUND"],
    [new ValidationError("Bad."), "BAD_USER_INPUT"],
    [new AuthenticationError("Who?"), "UNAUTHENTICATED"],
  ])("maps %s to its code when thrown unwrapped", (original, code) => {
    const masked = maskDomainError(wrapped(original as Error), "Unexpected.");

    expect(masked.message).toBe((original as Error).message);
    expect((masked as GraphQLError).extensions.code).toBe(code);
  });

  it("keeps the field path so the error still points at what raised it", () => {
    const masked = maskDomainError(
      wrapped(new ForbiddenError("Nope.")),
      "Unexpected.",
    );

    expect((masked as GraphQLError).path).toEqual(["note", "parent"]);
  });

  it("carries retryAfterMs through, which a backing-off client needs", () => {
    const masked = maskDomainError(
      wrapped(new RateLimitError("Slow down.", 1500)),
      "Unexpected.",
    );

    expect((masked as GraphQLError).extensions).toMatchObject({
      code: "TOO_MANY_REQUESTS",
      retryAfterMs: 1500,
    });
  });

  it("still masks a genuinely unexpected error", () => {
    const masked = maskDomainError(
      wrapped(new Error("connection reset by peer")),
      "Unexpected error.",
    );

    expect(masked.message).toBe("Unexpected error.");
    expect(masked.message).not.toContain("connection reset");
  });

  it("leaves an error a resolver already mapped alone", () => {
    // The ~162 existing try/catch blocks produce this shape. They must survive
    // the mask unchanged, or adding it would have rewritten every mapped error
    // in the app.
    //
    // Note the double wrap, which is what actually reaches the mask: the
    // resolver throws the GraphQLError toGraphQLError built, and graphql-js
    // then wraps *that* in a located error carrying it as `originalError`.
    let mapped: unknown;
    try {
      toGraphQLError(new ForbiddenError("Nope."));
    } catch (error) {
      mapped = error;
    }

    const masked = maskDomainError(
      new GraphQLError("Nope.", {
        originalError: mapped as Error,
        path: ["note", "parent"],
      }),
      "Unexpected.",
    );

    expect(masked.message).toBe("Nope.");
    expect((masked as GraphQLError).extensions.code).toBe("FORBIDDEN");
  });
});
