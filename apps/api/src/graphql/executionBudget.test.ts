import { describe, expect, it, vi } from "vitest";
import {
  buildSchema,
  execute,
  GraphQLError,
  GraphQLScalarType,
  isObjectType,
  parse,
  type GraphQLFieldResolver,
  type GraphQLSchema,
} from "graphql";

import {
  MAX_EXECUTION_UNITS,
  MAX_SUBSCRIPTION_EVENT_UNITS,
} from "../config/env";
import { ExecutionBudget, withExecutionBudget } from "./executionBudget";
import type { RequestCache } from "./requestCache";

/**
 * The shape the finding is about, reduced to its essentials: a Note that
 * re-enters itself through a list field, reachable from a list root. Nothing
 * about the real schema matters here except that the cycle exists.
 */
const typeDefs = /* GraphQL */ `
  type Note {
    id: ID!
    title: String!
    backlinks: [Note!]!
  }

  type Query {
    notes: [Note!]!
    note: Note!
  }
`;

interface FakeNote {
  id: string;
  title: string;
}

/**
 * `count` notes, each backlinked by `fanOut` of them — the graph an attacker
 * builds by creating N notes that all link each other, and, at a smaller
 * fanOut, the ordinary graph a real campaign has. `calls` counts resolver
 * invocations so a test can assert the traversal was bounded rather than
 * merely refused.
 */
function linkedNotesSchema(count: number, fanOut = count) {
  const notes: FakeNote[] = Array.from({ length: count }, (_, index) => ({
    id: `note-${index}`,
    title: `Note ${index}`,
  }));
  const backlinks = notes.slice(0, fanOut);
  const calls = { backlinks: 0 };

  const [resolvers] = withExecutionBudget([
    {
      Query: {
        notes: () => notes,
        note: () => notes[0],
      },
      Note: {
        id: (note: FakeNote) => note.id,
        title: (note: FakeNote) => note.title,
        backlinks: () => {
          calls.backlinks += 1;
          return backlinks;
        },
      },
    },
  ]);

  return { calls, schema: attachResolvers(buildSchema(typeDefs), resolvers) };
}

/**
 * Hangs the (already wrapped) resolvers off a schema built by graphql-js
 * itself. Deliberately not graphql-yoga's createSchema: that reaches
 * @graphql-tools, which under vitest resolves a second copy of the graphql
 * package, and graphql-js refuses to execute a schema built in another realm.
 */
function attachResolvers(
  schema: GraphQLSchema,
  resolvers: Record<string, unknown>,
): GraphQLSchema {
  for (const [typeName, fields] of Object.entries(resolvers)) {
    const type = schema.getType(typeName);

    if (!isObjectType(type)) {
      continue;
    }

    for (const [fieldName, resolver] of Object.entries(
      fields as Record<string, GraphQLFieldResolver<unknown, unknown>>,
    )) {
      type.getFields()[fieldName].resolve = resolver;
    }
  }

  return schema;
}

function nest(levels: number): string {
  let inner = "id";

  for (let level = 0; level < levels; level += 1) {
    inner = `backlinks { ${inner} }`;
  }

  return `{ notes { ${inner} } }`;
}

function run(
  built: ReturnType<typeof linkedNotesSchema>,
  source: string,
  budget: ExecutionBudget,
) {
  return execute({
    schema: built.schema,
    document: parse(source),
    contextValue: { executionBudget: budget },
  });
}

describe("ExecutionBudget", () => {
  it("allows spending right up to the limit", () => {
    const budget = new ExecutionBudget(10);

    budget.spend(4);
    budget.spend(6);

    expect(budget.spent).toBe(10);
  });

  it("throws a client-visible GraphQLError once the limit is crossed", () => {
    const budget = new ExecutionBudget(10);

    budget.spend(10);

    let thrown: unknown;
    try {
      budget.spend(1);
    } catch (error) {
      thrown = error;
    }

    expect(thrown).toBeInstanceOf(GraphQLError);
    // The two properties envelop's masking checks (isOriginalGraphQLError):
    // a GraphQLError with no wrapped originalError reaches the client as-is
    // rather than being replaced with "Unexpected error."
    expect((thrown as GraphQLError).name).toBe("GraphQLError");
    expect((thrown as GraphQLError).originalError).toBeUndefined();
    expect((thrown as GraphQLError).extensions.code).toBe(
      "EXECUTION_BUDGET_EXCEEDED",
    );
    expect((thrown as GraphQLError).message).toContain("10 units");
  });

  it("zeroes the counter on reset, so a long-lived subscription context is not slowly starved", () => {
    const budget = new ExecutionBudget(10);

    budget.spend(10);
    budget.reset();

    expect(budget.spent).toBe(0);
    expect(() => budget.spend(10)).not.toThrow();
  });

  // Resetting to the *request* ceiling is what turned the false-positive fix
  // into an amplifier: it made MAX_EXECUTION_UNITS a per-event allowance with
  // nothing bounding how many events an attacker can cause.
  it("adopts the new ceiling when reset is given one", () => {
    const budget = new ExecutionBudget(MAX_EXECUTION_UNITS);

    budget.spend(1_000);
    budget.reset(50);

    expect(budget.limit).toBe(50);
    expect(() => budget.spend(51)).toThrow(/50 units/);
  });
});

describe("withExecutionBudget", () => {
  it("charges one unit per object-returning field plus one per object it yields", async () => {
    const built = linkedNotesSchema(3);
    const budget = new ExecutionBudget(1_000);

    await run(built, `{ notes { id title } }`, budget);

    // notes: 1 for the field + 3 for the notes it returned. `id`/`title` are
    // leaves and cost nothing — they materialize nothing to recurse from.
    expect(budget.spent).toBe(4);
  });

  it("does not charge for leaf fields or for a single object", async () => {
    const built = linkedNotesSchema(1);
    const budget = new ExecutionBudget(1_000);

    await run(built, `{ note { id title } }`, budget);

    // 1 for the `note` field; the one object it yielded is already covered by
    // that unit, and neither leaf costs anything.
    expect(budget.spent).toBe(1);
  });

  // The regression test for the finding: 20 mutually-linked notes and
  // `backlinks` nested ten deep is depth 12 and 12 selected fields, so both
  // document-level caps wave it through, while the runtime fan-out is 20^10.
  // It has to be refused, and refused *cheaply*.
  it("rejects a deeply nested cyclic query that the depth and cost caps allow", async () => {
    const built = linkedNotesSchema(20);
    const budget = new ExecutionBudget(100_000);

    const result = await run(built, nest(10), budget);

    expect(result.errors?.[0]?.extensions?.code).toBe(
      "EXECUTION_BUDGET_EXCEEDED",
    );

    // Bounded, not merely refused. Without the budget this is 20^10 resolver
    // calls; charging each level *before* the level below it is scheduled is
    // what keeps the overshoot to a small multiple of the ceiling instead of
    // a whole extra level of fan-out. (Reaching this assertion at all also
    // proves it terminated well inside vitest's timeout.)
    expect(built.calls.backlinks).toBeLessThan(10 * budget.spent);
  });

  it("rejects a shallower cycle too, once the fan-out is dense enough", async () => {
    // Three levels over 100 mutually-linked notes: nothing about the document
    // is unusual, the density of the data is what makes it expensive.
    const built = linkedNotesSchema(100);

    const result = await run(built, nest(3), new ExecutionBudget(100_000));

    expect(result.errors?.[0]?.extensions?.code).toBe(
      "EXECUTION_BUDGET_EXCEEDED",
    );
  });

  it("lets the nesting apps/web actually sends through untouched", async () => {
    // The Notes query's real shape: one list of notes, each carrying its
    // one-level-deep link lists. Sized at the 500-row repository cap with
    // sixty links on every note — heavier than any real campaign — to show the
    // production ceiling still has room to spare.
    const built = linkedNotesSchema(500, 60);
    const budget = new ExecutionBudget(MAX_EXECUTION_UNITS);

    const result = await run(
      built,
      `{ notes { id title backlinks { id title } } }`,
      budget,
    );

    expect(result.errors).toBeUndefined();
    expect((result.data?.notes as unknown[]).length).toBe(500);
    expect(budget.spent).toBeLessThan(MAX_EXECUTION_UNITS / 2);
  });

  it("leaves entries that are not resolver functions alone", () => {
    const scalar = new GraphQLScalarType({ name: "JSON" });
    const enumMap = { LOW: "low" };

    const [wrapped] = withExecutionBudget([
      { JSON: scalar, Level: enumMap } as Record<string, unknown>,
    ]);

    expect(wrapped.JSON).toBe(scalar);
    expect((wrapped.Level as Record<string, unknown>).LOW).toBe("low");
  });

  it("wraps a subscription's resolve and resets the budget for each event", () => {
    const resolve = vi.fn((payload: unknown) => payload);
    const subscribe = () => undefined;

    const [wrapped] = withExecutionBudget([
      { Subscription: { onThing: { subscribe, resolve } } } as Record<
        string,
        unknown
      >,
    ]);
    const field = (wrapped.Subscription as Record<string, SubscriptionField>)
      .onThing;

    expect(field.subscribe).toBe(subscribe);
    expect(field.resolve).not.toBe(resolve);

    // A subscription's context is created once and reused for every published
    // event (see graphql/context.ts), so without the reset a stream that
    // stayed open long enough would eventually be killed for the crime of
    // being long-lived.
    const budget = new ExecutionBudget(100);
    budget.spend(100);

    field.resolve({}, {}, { executionBudget: budget }, leafInfo());

    expect(budget.spent).toBe(0);
    expect(resolve).toHaveBeenCalledTimes(1);
  });

  // The event ceiling is the bound on the amplifier: 20 open streams (the
  // MAX_SUBSCRIPTIONS_PER_USER cap) times one publish an attacker can drive
  // himself. Resetting to MAX_EXECUTION_UNITS made that product 5,000,000
  // budgeted resolver invocations from one cheap mutation.
  it("resets a subscription event to the subscription ceiling, not the request one", () => {
    const [wrapped] = withExecutionBudget([
      {
        Subscription: {
          onThing: { subscribe: () => undefined, resolve: () => null },
        },
      } as Record<string, unknown>,
    ]);
    const field = (wrapped.Subscription as Record<string, SubscriptionField>)
      .onThing;
    const budget = new ExecutionBudget(MAX_EXECUTION_UNITS);

    field.resolve({}, {}, { executionBudget: budget }, leafInfo());

    expect(budget.limit).toBe(MAX_SUBSCRIPTION_EVENT_UNITS);
    expect(MAX_SUBSCRIPTION_EVENT_UNITS).toBeLessThan(MAX_EXECUTION_UNITS);
  });

  /**
   * The other half of the per-event reset, and the reason it belongs here: a
   * subscription is ONE request for the whole life of its SSE connection, so
   * the "per-request" cache every guard reads authorization data through is
   * really a per-*connection* cache. An entity hidden, a note tightened or a
   * member demoted after the first event would go unnoticed for hours.
   */
  it("hands each subscription event a freshly built request cache", () => {
    const caches = [{ id: "first" }, { id: "second" }, { id: "third" }];
    const createRequestCache = vi.fn(() => caches.shift() as never);
    const seen: unknown[] = [];
    const [wrapped] = withExecutionBudget([
      {
        Subscription: {
          onThing: {
            subscribe: () => undefined,
            // Reads the cache the way a real payload resolver does — off the
            // context it was handed, not off a closure.
            resolve: (_parent, _args, context) => {
              seen.push((context as { requestCache?: unknown }).requestCache);
              return null;
            },
          },
        },
      } as Record<string, unknown>,
    ]);
    const field = (wrapped.Subscription as Record<string, SubscriptionField>)
      .onThing;
    // The connection's context object, reused for every event exactly as
    // graphql-js reuses it.
    const context = {
      executionBudget: new ExecutionBudget(),
      requestCache: { id: "connection" } as unknown as RequestCache,
      createRequestCache,
    };

    field.resolve({}, {}, context, leafInfo());
    field.resolve({}, {}, context, leafInfo());

    expect(createRequestCache).toHaveBeenCalledTimes(2);
    // Each event saw its own cache, and none of them was the one the
    // connection opened with.
    expect(seen).toEqual([{ id: "first" }, { id: "second" }]);
    // Mutated in place rather than copied: graphql-js hands every resolver in
    // the execution this same object, so an assignment is the only way the
    // fields *below* the root see the new cache too.
    expect(context.requestCache).toEqual({ id: "second" });
  });

  it("passes through when the context carries no budget", async () => {
    const built = linkedNotesSchema(2);

    const result = await execute({
      schema: built.schema,
      document: parse(`{ notes { id } }`),
      contextValue: {},
    });

    expect(result.errors).toBeUndefined();
  });
});

interface SubscriptionField {
  subscribe: unknown;
  resolve: (...args: never[]) => unknown;
}

/**
 * Just enough GraphQLResolveInfo for the wrapper's leaf check — a scalar
 * return type, so the subscription test exercises the reset without also
 * exercising the charge.
 */
function leafInfo() {
  return { returnType: { name: "String" } } as never;
}
