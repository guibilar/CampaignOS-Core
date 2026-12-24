import { CombinedError } from "urql";
import { GraphQLError } from "graphql";
import { describe, expect, it } from "vitest";

import { UNREACHABLE_SERVER_MESSAGE, formatGraphQLError } from "./graphqlError";

describe("formatGraphQLError", () => {
  it("returns undefined without an error", () => {
    expect(formatGraphQLError(undefined)).toBeUndefined();
  });

  it("shows the server's own message", () => {
    const error = new CombinedError({
      graphQLErrors: [new GraphQLError("Campaign not found.")],
    });
    expect(formatGraphQLError(error)).toBe("Campaign not found.");
  });

  it("never shows urql's raw network text", () => {
    const error = new CombinedError({
      networkError: new TypeError("Failed to fetch"),
    });
    expect(error.message).toContain("[Network]");
    expect(formatGraphQLError(error)).toBe(UNREACHABLE_SERVER_MESSAGE);
  });

  it("lets the call site's fallback render when there is nothing to say", () => {
    const error = new CombinedError({ graphQLErrors: [] });
    expect(formatGraphQLError(error) ?? "Couldn't save.").toBe(
      "Couldn't save.",
    );
  });
});
