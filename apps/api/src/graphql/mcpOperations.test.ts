import { globSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import { describe, expect, it } from "vitest";
import { buildSchema, parse, specifiedRules, validate } from "graphql";
import { operations } from "@campaignos/mcp-server";

import { MAX_QUERY_COST } from "../config/env";
import { createMaxCostRule } from "./queryCost";
import { preValidationRules } from "./server";

/**
 * The MCP server's documents against the rules this API actually enforces.
 *
 * packages/mcp-server validates its documents against the schema, but it
 * cannot run the cost, depth, unused-fragment and field-occurrence rules —
 * those live here. Without this, a field added to SEARCH_CAMPAIGN's hits could
 * push it past MAX_QUERY_COST and every AI client's search would fail with
 * GRAPHQL_VALIDATION_FAILED while that package's suite stayed green.
 */
const apiRoot = join(dirname(fileURLToPath(import.meta.url)), "..");

function apiSchema() {
  const sdl = globSync(join(apiRoot, "**/*.graphql"))
    .sort()
    .map((file) => readFileSync(file, "utf-8"))
    .join("\n");

  return buildSchema(sdl);
}

const documents = Object.entries(operations).filter(
  (entry): entry is [string, string] =>
    typeof entry[1] === "string" && /^\s*(query|mutation)\b/.test(entry[1]),
);

/** The cost at which a document is rejected, found by bisection. */
function costOf(schema: ReturnType<typeof apiSchema>, doc: string): number {
  let low = 0;
  let high = MAX_QUERY_COST;
  while (low < high) {
    const mid = Math.floor((low + high) / 2);
    const errors = validate(schema, parse(doc), [createMaxCostRule(mid)]);
    if (errors.length === 0) high = mid;
    else low = mid + 1;
  }
  return low;
}

describe("packages/mcp-server's operations", () => {
  it("are all found", () => {
    // If the export moves, fail loudly rather than pass over nothing.
    expect(documents.length).toBeGreaterThan(30);
  });

  it.each(documents)(
    "%s passes the production validation rules",
    (_name, doc) => {
      const errors = validate(apiSchema(), parse(doc), [
        ...specifiedRules,
        ...preValidationRules,
      ]);

      expect(errors.map((error) => error.message)).toEqual([]);
    },
  );

  /**
   * apps/web keeps its heaviest query under MAX_QUERY_COST / 2.6. The MCP
   * search is deliberately heavier — five types of hits, each with snippet
   * segments, in one call — so it gets its own, smaller margin: at least 25%
   * headroom, which still fails a change that adds a handful of fields under
   * the nested hit list (each costs 100 there).
   */
  it("keeps every document at least 25% under MAX_QUERY_COST", () => {
    const schema = apiSchema();
    const tooHeavy = documents
      .map(([name, doc]) => ({ name, cost: costOf(schema, doc) }))
      .filter(({ cost }) => cost > MAX_QUERY_COST * 0.75);

    expect(tooHeavy).toEqual([]);
  });
});
