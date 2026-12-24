import { globSync, readdirSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import { describe, expect, it } from "vitest";
import { buildSchema, parse, specifiedRules, validate } from "graphql";

import { MAX_QUERY_COST } from "../config/env";
import { createMaxCostRule, REFILL_LOOP_FIELD_COST } from "./queryCost";

// The same cyclic shape queryDepth.test.ts uses, plus a list root and a couple
// of scalar fields so breadth can be exercised independently of depth — the
// breadth blind spot is the whole reason this rule exists.
const schema = buildSchema(`
  type Entity {
    id: ID!
    name: String!
    relationships: [Entity!]!
    # A single nested object rather than a list, so the multiplier below can be
    # shown not to apply to it.
    related: Entity!
  }

  type Query {
    entity: Entity!
    entities: [Entity!]!
  }
`);

function costErrors(source: string, maxCost = 14): string[] {
  return validate(schema, parse(source), [
    ...specifiedRules,
    createMaxCostRule(maxCost),
  ]).map((error) => error.message);
}

describe("createMaxCostRule", () => {
  it("accepts an operation at exactly the limit", () => {
    // entity + id + name + relationships(a list, so 10) + name = 14
    expect(costErrors(`{ entity { id name relationships { name } } }`)).toEqual(
      [],
    );
  });

  it("rejects an operation one field past the limit", () => {
    // entity + id + name + relationships + id + name = 15
    const errors = costErrors(
      `{ entity { id name relationships { id name } } }`,
    );

    expect(errors).toHaveLength(1);
    expect(errors[0]).toContain("selects 15 fields");
    expect(errors[0]).toContain("maximum of 14");
  });

  // The KAN-232 shape: shallow enough that the depth cap never fires, but each
  // alias is its own root query.
  it("rejects an alias-spammed query the depth cap would wave through", () => {
    const aliases = Array.from(
      { length: 200 },
      (_, i) => `a${i}: entities { id }`,
    ).join(" ");

    // 200 aliases * (entities-as-a-list + id) = 2200, well past the 500 the
    // production cap allows. Under the earlier pricing — where the first list
    // level was free — this same document cost 400 and was accepted.
    const errors = costErrors(`{ ${aliases} }`, 500);

    expect(errors).toHaveLength(1);
    expect(errors[0]).toContain("selects 2200 fields");
    expect(errors[0]).toContain("maximum of 500");
  });

  it("counts fields reached through a named fragment spread", () => {
    // The spread itself is not a field, so this is entity + (id + name +
    // relationships + id + name) = 15, one past the limit.
    const errors = costErrors(`
      { entity { ...Fields } }
      fragment Fields on Entity { id name relationships { id name } }
    `);

    expect(errors).toHaveLength(1);
    expect(errors[0]).toContain("selects 15 fields");
  });

  it("does not count an inline fragment as a field of its own", () => {
    // entity + (id + name + relationships + name) = 14, exactly the limit.
    expect(
      costErrors(
        `{ entity { ... on Entity { id name relationships { name } } } }`,
      ),
    ).toEqual([]);
  });

  // Without a cycle guard this recurses forever during validation rather than
  // being reported, because nothing orders NoFragmentCyclesRule ahead of this
  // rule.
  it("terminates on a cyclic fragment spread", () => {
    const errors = costErrors(`
      { entity { ...A } }
      fragment A on Entity { relationships { ...B } }
      fragment B on Entity { relationships { ...A } }
    `);

    expect(errors.some((message) => message.includes("Cannot spread"))).toBe(
      true,
    );
  });

  // Each fragment spreads the next twice: 2^40 leaves. Walking spreads
  // naively took seconds at 22 levels and doubled with each one, during
  // validation, before any auth check. The count must still be exact.
  it("prices a doubling fragment chain without re-walking it", () => {
    const fragments = Array.from(
      { length: 40 },
      (_, i) => `fragment F${i} on Query { ...F${i + 1} ...F${i + 1} }`,
    ).join("\n");
    const document = parse(
      `{ ...F0 }\n${fragments}\nfragment F40 on Query { entity { id } }`,
    );

    const started = performance.now();
    const errors = validate(schema, document, [createMaxCostRule(14)]);

    expect(performance.now() - started).toBeLessThan(1000);
    expect(errors.map((error) => error.message)).toEqual([
      `Query selects ${2 * 2 ** 40} fields, which exceeds the maximum of 14.`,
    ]);
  });

  it("prices a fragment by where it is spread: inside a list or not", () => {
    // Under `entities` the fragment's own list is nested, so its subtree is
    // multiplied: 10 + (10 + 10). Under `entity` it is not: 1 + (10 + 1).
    const errors = costErrors(`
      { entities { ...R } entity { ...R } }
      fragment R on Entity { relationships { id } }
    `);

    expect(errors).toEqual([
      "Query selects 42 fields, which exceeds the maximum of 14.",
    ]);
  });

  it("exempts introspection, whose shape is fixed by the spec", () => {
    const errors = costErrors(
      `{ __schema { types { fields { name } } } __type(name: "Entity") { name } }`,
    );

    expect(errors).toEqual([]);
  });

  it("measures each operation in a document independently", () => {
    const errors = costErrors(`
      query Small { entity { id } }
      query Big { entities { id name relationships { id name } } }
    `);

    // Big is entities(10) + id + name + relationships(10) + (id + name) x10,
    // the nested-list multiplier below.
    expect(errors).toHaveLength(1);
    expect(errors[0]).toContain("selects 42 fields");
  });

  // `relationships` re-enters `Entity`, so each extra level of it multiplies
  // the level below at runtime while adding a single field name to the
  // document. Flat counting cannot see that; this is the part of the rule that
  // can.
  describe("nested list fan-out", () => {
    // A root list used to be free, which is what made 250 aliased
    // `notes(campaignId:)` selections price at exactly the cap while
    // materializing ~125,000 whole rows. A list field is now charged the rows
    // it stands for wherever it appears.
    it("charges a list field for the rows it stands for, even at the top level", () => {
      // entities(10) + id + name = 12, against 3 for the identical selection
      // under the non-list `entity` root.
      expect(costErrors(`{ entities { id name } }`, 12)).toEqual([]);
      expect(costErrors(`{ entity { id name } }`, 3)).toEqual([]);

      const errors = costErrors(`{ entities { id name } }`, 11);
      expect(errors[0]).toContain("selects 12 fields");
    });

    it("does not multiply the subtree of a single list level", () => {
      // Nothing is being multiplied yet, so `id`/`name` still cost one each —
      // only the list field itself carries a row count.
      expect(costErrors(`{ entities { id name } }`, 12)).toEqual([]);
    });

    it("charges a list inside a list ten times over", () => {
      // entities(10) + relationships(10) + id x10 = 30.
      const errors = costErrors(`{ entities { relationships { id } } }`, 29);

      expect(errors).toHaveLength(1);
      expect(errors[0]).toContain("selects 30 fields");
    });

    it("compounds with every further level, so a cycle prices itself out", () => {
      // 10 + 10 + 100 + 100 = 220, against a document of four field names that
      // the depth cap (12) waves straight through.
      const errors = costErrors(
        `{ entities { relationships { relationships { id } } } }`,
        219,
      );

      expect(errors).toHaveLength(1);
      expect(errors[0]).toContain("selects 220 fields");
    });

    it("leaves a single object nested under a list alone", () => {
      // `entity` is not a list, so it costs one and multiplies nothing —
      // exactly the shape Relationships.graphql uses for source/target entity.
      // entities(10) + id + related + id + name = 14.
      expect(costErrors(`{ entities { id related { id name } } }`, 14)).toEqual(
        [],
      );
    });

    it("prices a fragment spread at the position it is spread into", () => {
      // The spread sits under two list levels, so its fields cost ten each:
      // entities(10) + relationships(10) + (id + name) x10 = 40.
      const errors = costErrors(
        `
          { entities { relationships { ...Fields } } }
          fragment Fields on Entity { id name }
        `,
        39,
      );

      expect(errors).toHaveLength(1);
      expect(errors[0]).toContain("selects 40 fields");
    });
  });
});

/**
 * The regression guard for the multiplier: every operation apps/web actually
 * sends, validated against the real SDL and the production cap.
 *
 * A cost rule is only worth having if it never fires on the client it ships
 * with — the failure mode for one that does is that somebody raises the cap
 * until it stops complaining, and the rule stops meaning anything. These are
 * the documents graphql-codegen builds apps/web's hooks from, so a future
 * query that grows a third nested list fails here rather than in production.
 *
 * The schema is rebuilt from the .graphql files rather than imported from
 * ./schema because the multiplier needs type information and graphql-js will
 * only give it for a schema built by graphql-js — createSchema goes through
 * @graphql-tools, which vitest resolves against a second copy of the graphql
 * package. The SDL is the same either way; only the resolvers are missing, and
 * validation does not need them.
 */
describe("apps/web's real operations", () => {
  const apiRoot = join(dirname(fileURLToPath(import.meta.url)), "..");
  const documentsDir = join(apiRoot, "../../web/src/graphql");

  function apiSchema() {
    const sdl = globSync(join(apiRoot, "**/*.graphql"))
      .sort()
      .map((file) => readFileSync(file, "utf-8"))
      .join("\n");

    return buildSchema(sdl);
  }

  it("all price well under MAX_QUERY_COST", () => {
    const schemaUnderTest = apiSchema();
    const rule = createMaxCostRule(MAX_QUERY_COST);
    const files = readdirSync(documentsDir).filter((file) =>
      file.endsWith(".graphql"),
    );

    // A sanity check on the glob: if the layout ever moves, this test must
    // fail loudly rather than quietly pass over an empty list.
    expect(files.length).toBeGreaterThan(50);

    // specifiedRules alongside the cost rule so a schema that drifted out of
    // sync with these documents fails here too — otherwise unknown fields
    // would just resolve to no type information and the multiplier would
    // silently stop applying, leaving this test passing and meaningless.
    const rejected = files.flatMap((file) =>
      validate(
        schemaUnderTest,
        parse(readFileSync(join(documentsDir, file), "utf-8")),
        [...specifiedRules, rule],
      ).map((error) => `${file}: ${error.message}`),
    );

    expect(rejected).toEqual([]);
  });

  it("prices the heaviest list of them, Entities, at a fraction of the cap", () => {
    const schemaUnderTest = apiSchema();
    const document = parse(
      readFileSync(join(documentsDir, "entities.graphql"), "utf-8"),
    );

    // 54: the entity list costs its row count, and the `tags` list hanging off
    // each entity is the one nested level that gets multiplied. Asserted
    // exactly, both to show the multiplier really is engaged here (a schema
    // that lost its type information would score 17) and to make any future
    // growth in this query a deliberate decision — `pageCursor` took it from 53
    // to 54. (Notes used to hold this
    // spot at 189, with three link lists per note; the list now carries no
    // links — see apps/web's notes.graphql — and costs 28.)
    expect(
      validate(schemaUnderTest, document, [createMaxCostRule(54)]),
    ).toEqual([]);
    expect(
      validate(schemaUnderTest, document, [createMaxCostRule(53)]).map(
        (error) => error.message,
      ),
    ).toEqual(["Query selects 54 fields, which exceeds the maximum of 53."]);
    expect(
      validate(
        schemaUnderTest,
        parse(readFileSync(join(documentsDir, "notes.graphql"), "utf-8")),
        [createMaxCostRule(28)],
      ),
    ).toEqual([]);
    // Better than 2.6x of headroom on every list document the app sends, which
    // is what keeps this rule from being the thing somebody switches off.
    expect(MAX_QUERY_COST).toBeGreaterThan(189 * 2);
  });

  /**
   * The attack the list-field price exists for, priced against the real schema
   * rather than the toy one above.
   *
   * `notes(campaignId:)` returns up to 500 whole Notes with their `content`, so
   * repeating it under aliases multiplies rows without touching depth. Under
   * the earlier pricing each alias cost 2 and 250 of them landed on exactly
   * MAX_QUERY_COST — accepted, because the rule rejects on `cost > maxCost`.
   */
  it("refuses an aliased root-list query that used to land on exactly the cap", () => {
    const schemaUnderTest = apiSchema();
    const rule = createMaxCostRule(MAX_QUERY_COST);

    function aliasedNotes(count: number) {
      return parse(
        `{ ${Array.from(
          { length: count },
          (_, i) => `a${i}: notes(campaignId: "c") { content }`,
        ).join(" ")} }`,
      );
    }

    expect(
      validate(schemaUnderTest, aliasedNotes(250), [rule]).map(
        (error) => error.message,
      ),
    ).toEqual([
      `Query selects 2750 fields, which exceeds the maximum of ${MAX_QUERY_COST}.`,
    ]);

    // 11 per alias against a cap of 500: 45 fit, 46 do not. What still gets
    // through is 45 selections of one memoized read (requestCache.listNotes),
    // not 45 separate 500-row queries.
    expect(validate(schemaUnderTest, aliasedNotes(45), [rule])).toEqual([]);
    expect(validate(schemaUnderTest, aliasedNotes(46), [rule])).toHaveLength(1);
  });
});

describe("refill-loop root fields", () => {
  const feedSchema = buildSchema(`
    type DiceRollPage {
      hasMore: Boolean!
    }

    type Query {
      campaignDiceRolls: DiceRollPage!
      campaign: DiceRollPage!
    }
  `);

  function feedCost(source: string, maxCost: number): string[] {
    return validate(feedSchema, parse(source), [
      ...specifiedRules,
      createMaxCostRule(maxCost),
    ]).map((error) => error.message);
  }

  it("prices a filtered feed far above an ordinary root field", () => {
    const aliases = Array.from(
      { length: 10 },
      (_, i) => `a${i}: campaignDiceRolls { hasMore }`,
    ).join(" ");

    // Ten aliases of a plain root field are cheap...
    expect(
      feedCost(
        `{ ${aliases.replaceAll("campaignDiceRolls", "campaign")} }`,
        500,
      ),
    ).toEqual([]);
    // ...ten aliases of the refill loop are not.
    expect(feedCost(`{ ${aliases} }`, 500)).toHaveLength(1);
    expect(REFILL_LOOP_FIELD_COST).toBeGreaterThanOrEqual(50);
  });

  it("still lets the app's single feed query through", () => {
    expect(feedCost(`{ campaignDiceRolls { hasMore } }`, 500)).toEqual([]);
  });
});
