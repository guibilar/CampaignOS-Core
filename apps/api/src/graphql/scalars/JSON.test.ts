import { describe, expect, it } from "vitest";
import { graphql, GraphQLObjectType, GraphQLSchema } from "graphql";
import { JSONScalar } from "./JSON.js";

const schema = new GraphQLSchema({
  query: new GraphQLObjectType({
    name: "Query",
    fields: {
      echo: {
        type: JSONScalar,
        args: { v: { type: JSONScalar } },
        resolve: (_root, args: { v: unknown }) => args.v,
      },
    },
  }),
});

async function run(source: string, variableValues?: Record<string, unknown>) {
  return graphql({ schema, source, variableValues });
}

describe("JSON scalar", () => {
  it("substitutes variables nested inside an object literal", async () => {
    const result = await run(
      "query ($hp: JSON) { echo(v: { hp: $hp, mp: 3 }) }",
      { hp: 7 },
    );
    expect(result.errors).toBeUndefined();
    expect(result.data?.echo).toEqual({ hp: 7, mp: 3 });
  });

  it("drops a key whose variable was not provided rather than nulling it", async () => {
    const result = await run(
      "query ($hp: JSON) { echo(v: { hp: $hp, mp: 3 }) }",
    );
    expect(result.errors).toBeUndefined();
    expect(result.data?.echo).toEqual({ mp: 3 });
  });

  it("substitutes variables inside lists", async () => {
    const result = await run("query ($a: JSON) { echo(v: [$a, 2]) }", { a: 1 });
    expect(result.errors).toBeUndefined();
    expect(result.data?.echo).toEqual([1, 2]);
  });

  it("rejects a non-finite number literal", async () => {
    const result = await run("{ echo(v: { hp: 1e999 }) }");
    expect(result.errors?.length).toBeGreaterThan(0);
  });

  it("rejects a non-finite number arriving through a variable", async () => {
    const result = await run("query ($v: JSON) { echo(v: $v) }", {
      v: { hp: JSON.parse("1e999") },
    });
    expect(result.errors?.length).toBeGreaterThan(0);
  });

  it("still accepts plain literals", async () => {
    const result = await run(
      '{ echo(v: { a: "x", b: true, c: null, d: [1.5] }) }',
    );
    expect(result.errors).toBeUndefined();
    expect(result.data?.echo).toEqual({ a: "x", b: true, c: null, d: [1.5] });
  });
});
