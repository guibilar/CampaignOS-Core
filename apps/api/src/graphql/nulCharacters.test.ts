import { describe, expect, it } from "vitest";
import { createSchema, createYoga } from "graphql-yoga";
import { parse } from "graphql";

import {
  containsNul,
  documentContainsNul,
  useRejectNulCharacters,
} from "./nulCharacters";

const yoga = createYoga({
  schema: createSchema({
    typeDefs: /* GraphQL */ `
      type Query {
        echo(text: String!): String!
      }
    `,
    resolvers: {
      Query: { echo: (_: unknown, args: { text: string }) => args.text },
    },
  }),
  plugins: [useRejectNulCharacters()],
  maskedErrors: false,
});

async function run(body: unknown) {
  const response = await yoga.fetch("http://localhost/graphql", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
  return (await response.json()) as {
    data?: unknown;
    errors?: Array<{ message: string; extensions?: { code?: string } }>;
  };
}

describe("useRejectNulCharacters", () => {
  it("refuses a NUL in a variable as bad input", async () => {
    const result = await run({
      query: "query ($t: String!) { echo(text: $t) }",
      variables: { t: "a\u0000b" },
    });

    expect(result.errors?.[0]?.extensions?.code).toBe("BAD_USER_INPUT");
  });

  it("refuses a NUL in an inline literal", async () => {
    const result = await run({ query: '{ echo(text: "a\\u0000b") }' });

    expect(result.errors?.[0]?.extensions?.code).toBe("BAD_USER_INPUT");
  });

  it("lets ordinary text through", async () => {
    const result = await run({ query: '{ echo(text: "hello") }' });

    expect(result).toEqual({ data: { echo: "hello" } });
  });
});

describe("containsNul", () => {
  it("finds NUL in nested values and keys, iteratively", () => {
    let deep: unknown = "x\u0000";
    for (let i = 0; i < 100_000; i++) deep = [deep];

    expect(containsNul(deep)).toBe(true);
    expect(containsNul({ ["k\u0000"]: 1 })).toBe(true);
    expect(containsNul({ a: ["b", { c: "d" }] })).toBe(false);
  });

  it("checks document string literals", () => {
    expect(documentContainsNul(parse('{ a(b: "\\u0000") }'))).toBe(true);
    expect(documentContainsNul(parse('{ a(b: "ok") }'))).toBe(false);
  });
});
