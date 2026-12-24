import { describe, expect, it } from "vitest";
import { buildSchema, parse, specifiedRules, validate } from "graphql";

import { createMaxDepthRule } from "./queryDepth";

// A deliberately cyclic schema, mirroring the shape the real one has
// (Entity -> relationships -> Entity), since that cycle is the whole reason
// the rule exists.
const schema = buildSchema(`
  type Entity {
    name: String!
    relationships: [Entity!]!
  }

  type Query {
    entity: Entity!
  }
`);

function depthErrors(source: string, maxDepth = 3): string[] {
  return validate(schema, parse(source), [
    ...specifiedRules,
    createMaxDepthRule(maxDepth),
  ]).map((error) => error.message);
}

describe("createMaxDepthRule", () => {
  it("accepts an operation at exactly the limit", () => {
    // entity -> relationships -> name = 3
    expect(depthErrors(`{ entity { relationships { name } } }`)).toEqual([]);
  });

  it("rejects an operation one level past the limit", () => {
    const errors = depthErrors(
      `{ entity { relationships { relationships { name } } } }`,
    );

    expect(errors).toHaveLength(1);
    expect(errors[0]).toContain("nested 4 levels deep");
    expect(errors[0]).toContain("maximum of 3");
  });

  it("counts depth reached through a named fragment spread", () => {
    // The spread itself is not a level, so this is entity -> relationships
    // -> relationships -> name = 4, one past the limit.
    const errors = depthErrors(`
      { entity { relationships { ...Deep } } }
      fragment Deep on Entity { relationships { name } }
    `);

    expect(errors).toHaveLength(1);
    expect(errors[0]).toContain("nested 4 levels deep");
  });

  it("does not count an inline fragment as a level of its own", () => {
    expect(
      depthErrors(`{ entity { ... on Entity { relationships { name } } } }`),
    ).toEqual([]);
  });

  // Without a cycle guard this hangs the process during validation rather
  // than being reported, because nothing orders NoFragmentCyclesRule ahead
  // of this rule.
  it("terminates on a cyclic fragment spread", () => {
    const errors = depthErrors(`
      { entity { ...A } }
      fragment A on Entity { relationships { ...B } }
      fragment B on Entity { relationships { ...A } }
    `);

    expect(errors.some((message) => message.includes("Cannot spread"))).toBe(
      true,
    );
  });

  // Each fragment spreads the next twice, so walking spreads naively is 2^n.
  // Validation runs before any auth check, so this was a cheap way for anyone
  // to hold the CPU; a fragment's depth is now measured once.
  it("measures a doubling fragment chain without re-walking it", () => {
    const fragments = Array.from(
      { length: 40 },
      (_, i) => `fragment F${i} on Query { ...F${i + 1} ...F${i + 1} }`,
    ).join("\n");
    const document = parse(
      `{ ...F0 }\n${fragments}\nfragment F40 on Query { entity { name } }`,
    );

    const started = performance.now();
    const errors = validate(schema, document, [createMaxDepthRule(1)]);

    expect(performance.now() - started).toBeLessThan(1000);
    expect(errors.map((error) => error.message)).toEqual([
      "Query is nested 2 levels deep, which exceeds the maximum of 1.",
    ]);
  });

  it("exempts introspection, whose depth is fixed by the spec", () => {
    const errors = depthErrors(
      `{ __schema { types { fields { type { ofType { name } } } } } }`,
    );

    expect(errors).toEqual([]);
  });

  it("measures each operation in a document independently", () => {
    const errors = depthErrors(`
      query Shallow { entity { name } }
      query Deep { entity { relationships { relationships { name } } } }
    `);

    expect(errors).toHaveLength(1);
    expect(errors[0]).toContain("nested 4 levels deep");
  });
});
