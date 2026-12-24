import { describe, expect, it } from "vitest";
import { parse } from "graphql";
import { ApiTokenScope } from "@campaignos/domain";

import { useApiTokenScope } from "./apiTokenScope";
import type { GraphQLContext } from "./context";

type OnExecute = NonNullable<ReturnType<typeof useApiTokenScope>["onExecute"]>;

/**
 * Drives the plugin's onExecute hook the way envelop does, with just the
 * three fields it reads off the execution args.
 */
function execute(
  document: string,
  contextValue: Partial<GraphQLContext>,
  operationName?: string,
): void {
  const plugin = useApiTokenScope();

  (plugin.onExecute as OnExecute)({
    args: { document: parse(document), operationName, contextValue },
  } as unknown as Parameters<OnExecute>[0]);
}

const readOnly: Partial<GraphQLContext> = {
  tokenKind: "API_TOKEN",
  tokenScope: { scope: ApiTokenScope.READ_ONLY, campaignIds: [] },
};

const readWrite: Partial<GraphQLContext> = {
  tokenKind: "API_TOKEN",
  tokenScope: { scope: ApiTokenScope.READ_WRITE, campaignIds: [] },
};

const passwordSession: Partial<GraphQLContext> = {
  tokenKind: "JWT",
  tokenScope: null,
};

describe("useApiTokenScope", () => {
  it("refuses a mutation from a READ_ONLY token", () => {
    expect(() =>
      execute("mutation { createEntity(input: {}) { id } }", readOnly),
    ).toThrow("This API token is read-only and cannot perform mutations.");
  });

  it("refuses an upload mutation from a READ_ONLY token", () => {
    // Uploads are the reason this has to be operation-level rather than a
    // list of known-dangerous field names.
    expect(() =>
      execute('mutation { uploadEntityImage(entityId: "e") { id } }', readOnly),
    ).toThrow(/read-only/);
  });

  // A read-only token must still be able to burn itself — the resolver holds
  // it to its own id.
  it("lets a READ_ONLY token run revokeApiToken alone", () => {
    expect(() =>
      execute('mutation { revokeApiToken(id: "t") }', readOnly),
    ).not.toThrow();
  });

  it("refuses revokeApiToken bundled with any other mutation", () => {
    expect(() =>
      execute(
        'mutation { revokeApiToken(id: "t") createEntity(input: {}) { id } }',
        readOnly,
      ),
    ).toThrow(/read-only/);
  });

  it("refuses a root fragment spread even if it hides revokeApiToken", () => {
    expect(() =>
      execute(
        'mutation { ...F } fragment F on Mutation { revokeApiToken(id: "t") }',
        readOnly,
      ),
    ).toThrow(/read-only/);
  });

  it("allows a query from a READ_ONLY token", () => {
    expect(() => execute("query { campaigns { id } }", readOnly)).not.toThrow();
  });

  it("allows an anonymous query from a READ_ONLY token", () => {
    expect(() => execute("{ campaigns { id } }", readOnly)).not.toThrow();
  });

  it("allows a subscription from a READ_ONLY token", () => {
    expect(() =>
      execute("subscription { campaignBroadcast { id } }", readOnly),
    ).not.toThrow();
  });

  it("allows a mutation from a READ_WRITE token", () => {
    expect(() =>
      execute("mutation { createEntity(input: {}) { id } }", readWrite),
    ).not.toThrow();
  });

  it("allows a mutation from a password-backed session", () => {
    expect(() =>
      execute("mutation { createEntity(input: {}) { id } }", passwordSession),
    ).not.toThrow();
  });

  it("allows a mutation when there is no token scope at all", () => {
    expect(() =>
      execute("mutation { createEntity(input: {}) { id } }", {}),
    ).not.toThrow();
  });

  describe("multi-operation documents", () => {
    const document = `
      query ReadIt { campaigns { id } }
      mutation WriteIt { createEntity(input: {}) { id } }
    `;

    it("refuses when the named operation is the mutation", () => {
      expect(() => execute(document, readOnly, "WriteIt")).toThrow(/read-only/);
    });

    it("allows when the named operation is the query", () => {
      // The mutation's mere presence in the document is not the question —
      // only what the request actually selected. Scanning definitions rather
      // than resolving the named operation would get this backwards in one
      // direction or the other.
      expect(() => execute(document, readOnly, "ReadIt")).not.toThrow();
    });
  });
});
