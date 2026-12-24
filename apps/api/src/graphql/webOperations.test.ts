import { globSync, readdirSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  buildSchema,
  Kind,
  parse,
  specifiedRules,
  validate,
  visit,
  type DocumentNode,
  type FieldNode,
} from "graphql";

import { MAX_QUERY_COST } from "../config/env";
import { createMaxCostRule } from "./queryCost";
import { preValidationRules } from "./server";

/**
 * apps/web's documents, as urql actually sends them, against every rule this
 * API enforces.
 *
 * queryCost.test.ts prices the raw `.graphql` sources, but the client never
 * sends those: urql's cache adds `__typename` to every selection set below the
 * operation root, and since `__typename` is priced (see queryCost.ts) the wire
 * form costs more than the source. The search query sat nine units under the
 * cap that way while the source-level test reported comfortable headroom.
 */
const apiRoot = join(dirname(fileURLToPath(import.meta.url)), "..");
const documentsDir = join(apiRoot, "../../web/src/graphql");

function apiSchema() {
  const sdl = globSync(join(apiRoot, "**/*.graphql"))
    .sort()
    .map((file) => readFileSync(file, "utf-8"))
    .join("\n");

  return buildSchema(sdl);
}

const TYPENAME: FieldNode = {
  kind: Kind.FIELD,
  name: { kind: Kind.NAME, value: "__typename" },
};

/** What urql's `formatDocument` does: `__typename` in every nested selection. */
function withTypenames(document: DocumentNode): DocumentNode {
  return visit(document, {
    SelectionSet: {
      leave(node, _key, parent) {
        if (
          parent &&
          !Array.isArray(parent) &&
          (parent as { kind?: string }).kind === Kind.OPERATION_DEFINITION
        ) {
          return undefined;
        }
        const has = node.selections.some(
          (selection) =>
            selection.kind === Kind.FIELD &&
            selection.name.value === "__typename",
        );
        return has
          ? undefined
          : { ...node, selections: [...node.selections, TYPENAME] };
      },
    },
  });
}

function costOf(
  schema: ReturnType<typeof apiSchema>,
  document: DocumentNode,
): number {
  let low = 0;
  let high = MAX_QUERY_COST * 2;
  while (low < high) {
    const mid = Math.floor((low + high) / 2);
    if (validate(schema, document, [createMaxCostRule(mid)]).length === 0) {
      high = mid;
    } else {
      low = mid + 1;
    }
  }
  return low;
}

const files = readdirSync(documentsDir).filter((file) =>
  file.endsWith(".graphql"),
);

describe("apps/web's operations as sent", () => {
  it("are all found", () => {
    expect(files.length).toBeGreaterThan(50);
  });

  it("all pass the production validation rules with __typename added", () => {
    const schema = apiSchema();
    const rejected = files.flatMap((file) =>
      validate(
        schema,
        withTypenames(parse(readFileSync(join(documentsDir, file), "utf-8"))),
        [...specifiedRules, ...preValidationRules],
      ).map((error) => `${file}: ${error.message}`),
    );

    expect(rejected).toEqual([]);
  });

  /**
   * At least 25% under the cap, so the next field added to a heavy query is a
   * visible decision rather than an outage. The search query is the one this
   * exists for: it used to cost 491 of 500 as sent.
   */
  it("keeps every document at least 25% under MAX_QUERY_COST", () => {
    const schema = apiSchema();
    const tooHeavy = files
      .map((file) => ({
        file,
        cost: costOf(
          schema,
          withTypenames(parse(readFileSync(join(documentsDir, file), "utf-8"))),
        ),
      }))
      .filter(({ cost }) => cost > MAX_QUERY_COST * 0.75);

    expect(tooHeavy).toEqual([]);
  });

  it("prices the search query well under the cap", () => {
    const schema = apiSchema();
    const cost = costOf(
      schema,
      withTypenames(
        parse(
          readFileSync(join(documentsDir, "searchCampaign.graphql"), "utf-8"),
        ),
      ),
    );
    expect(cost).toBeLessThanOrEqual(MAX_QUERY_COST * 0.75);
  });
});
