import { GraphQLError, GraphQLScalarType, Kind } from "graphql";
import type { ConstValueNode, ValueNode } from "graphql";

// The only field using this today is Entity.extensionValues (KAN-193) —
// every other Json Prisma column in this API (DiceRoll.groups,
// WorkspaceState.layout/theme, Territory.geometry) is exposed as a fixed
// structured GraphQL type instead, because those have a known shape at
// schema-authoring time. extensionValues doesn't: its shape is
// plugin-defined and varies by Entity.type, so a generic scalar is the
// right call here rather than an exception to avoid.

const NON_FINITE_MESSAGE = "JSON numbers must be finite.";

function finiteNumber(raw: string): number {
  const value = Number(raw);
  // `1e999` parses to Infinity. Nothing downstream can store it — JSON
  // serialization turns it into null — so accepting it here is a write that
  // silently becomes something else.
  if (!Number.isFinite(value)) {
    throw new GraphQLError(NON_FINITE_MESSAGE);
  }
  return value;
}

/**
 * Literal coercion. `variables` matters: graphql 17 hands a scalar's
 * `parseLiteral` the raw node, so `{hp: $hp}` arrives with a VARIABLE node
 * inside the object. Ignoring it used to turn every such value into `null` —
 * a patch that cleared the field it meant to set, with no error.
 */
function parseLiteral(
  ast: ValueNode,
  variables?: Record<string, unknown> | null,
): unknown {
  switch (ast.kind) {
    case Kind.STRING:
    case Kind.BOOLEAN:
      return ast.value;
    case Kind.INT:
    case Kind.FLOAT:
      return finiteNumber(ast.value);
    case Kind.NULL:
      return null;
    case Kind.VARIABLE: {
      const value = variables?.[ast.name.value];
      assertFinite(value);
      return value;
    }
    case Kind.OBJECT: {
      const entries: [string, unknown][] = [];
      for (const field of ast.fields) {
        // An unset variable means "this key is absent", not "this key is
        // null" — the same reading GraphQL gives an unset variable anywhere
        // else in an input object.
        if (
          field.value.kind === Kind.VARIABLE &&
          (variables == null || !(field.value.name.value in variables))
        ) {
          continue;
        }
        entries.push([field.name.value, parseLiteral(field.value, variables)]);
      }
      return Object.fromEntries(entries);
    }
    case Kind.LIST:
      return ast.values.map((value) => parseLiteral(value, variables));
    default:
      return null;
  }
}

function assertFinite(value: unknown, depth = 0): void {
  // Deep enough for any sheet; the domain caps depth far below this anyway.
  if (depth > 64) return;
  if (typeof value === "number") {
    if (!Number.isFinite(value)) throw new GraphQLError(NON_FINITE_MESSAGE);
    return;
  }
  if (Array.isArray(value)) {
    for (const item of value) assertFinite(item, depth + 1);
    return;
  }
  if (value !== null && typeof value === "object") {
    for (const item of Object.values(value)) assertFinite(item, depth + 1);
  }
}

function coerceVariableValue(value: unknown): unknown {
  assertFinite(value);
  return value;
}

export const JSONScalar = new GraphQLScalarType({
  name: "JSON",
  description:
    "An arbitrary JSON value, used only for plugin-defined Entity.extensionValues " +
    "(shape not fixed at schema-authoring time — see EntityExtension in @campaignos/plugin-sdk).",
  serialize: (value) => value,
  // A JSON variable can still carry Infinity: JSON.parse("1e999") produces it.
  parseValue: coerceVariableValue,
  coerceInputValue: coerceVariableValue,
  parseLiteral,
  // graphql 17's preferred path: variables are already substituted into the
  // node before this is called, so it only ever sees constant literals.
  coerceInputLiteral: (ast: ConstValueNode) => parseLiteral(ast),
});
