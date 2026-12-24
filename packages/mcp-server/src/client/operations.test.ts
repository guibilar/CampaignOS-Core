import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { globSync } from "glob";
import { buildSchema, parse, validate, specifiedRules } from "graphql";
import { describe, expect, it } from "vitest";

import * as operations from "./operations";

/**
 * Validates every document this server sends against the API's actual
 * schema.
 *
 * This is the test that earns its keep. Introspection is off in production,
 * so nothing at runtime will tell us a field was renamed or never existed —
 * the first sign would be a tool failing in a user's AI client. Reading the
 * schema straight off apps/api's .graphql files is the same trick
 * apps/web/codegen.ts uses, and it means a field removed there breaks this
 * suite rather than a deployment.
 */
const apiSchemaDir = join(
  dirname(fileURLToPath(import.meta.url)),
  "..",
  "..",
  "..",
  "..",
  "apps",
  "api",
  "src",
);

function loadApiSchema() {
  const files = [
    join(apiSchemaDir, "graphql", "schema", "Root.graphql"),
    // A forward-slash pattern against `cwd`, never a joined path: on Windows
    // `join` yields backslashes, which glob reads as escapes and matches
    // nothing.
    ...globSync("modules/*/graphql/schema/*.graphql", {
      cwd: apiSchemaDir,
      absolute: true,
    }),
  ];

  expect(files.length).toBeGreaterThan(10);

  return buildSchema(
    files.map((file) => readFileSync(file, "utf-8")).join("\n"),
  );
}

const schema = loadApiSchema();

const documents = Object.entries(operations).filter(
  ([, value]) => typeof value === "string",
) as Array<[string, string]>;

describe("MCP GraphQL documents", () => {
  it("covers every exported operation", () => {
    expect(documents.length).toBeGreaterThanOrEqual(18);
  });

  it.each(documents)(
    "%s is valid against the live API schema",
    (_name, doc) => {
      const errors = validate(schema, parse(doc), specifiedRules);

      expect(errors.map((error) => error.message)).toEqual([]);
    },
  );

  /**
   * apps/api caps breadth at MAX_QUERY_COST (500 selected fields, aliases
   * counted) and depth at MAX_QUERY_DEPTH (12). The composite reads are the
   * ones that could plausibly approach either, so they are measured rather
   * than assumed — raising a server cap to accommodate a client is the wrong
   * way round.
   */
  it.each(documents)("%s stays inside the server's depth cap", (_name, doc) => {
    const depthOf = (node: {
      selectionSet?: { selections: unknown[] };
    }): number =>
      node.selectionSet
        ? 1 +
          Math.max(
            ...node.selectionSet.selections.map((selection) =>
              depthOf(
                selection as { selectionSet?: { selections: unknown[] } },
              ),
            ),
          )
        : 0;

    const depth = Math.max(
      ...parse(doc).definitions.map((definition) =>
        depthOf(definition as { selectionSet?: { selections: unknown[] } }),
      ),
    );

    expect(depth).toBeLessThanOrEqual(12);
  });

  it.each(documents)("%s stays inside the server's cost cap", (_name, doc) => {
    const count = (doc.match(/\b[a-zA-Z_][a-zA-Z0-9_]*\b/g) ?? []).length;

    // A coarse size guard only — NOT the server's cost model, which multiplies
    // nested lists by 10 (SEARCH_CAMPAIGN has ~36 identifiers but really costs
    // ~364). The real check, with the server's own cost/depth/fragment/
    // occurrence rules, is apps/api's src/graphql/mcpOperations.test.ts.
    expect(count).toBeLessThan(500);
  });
});
