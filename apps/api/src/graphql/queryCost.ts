import {
  getNamedType,
  getNullableType,
  GraphQLError,
  isInterfaceType,
  isListType,
  isObjectType,
  Kind,
} from "graphql";
import type {
  ASTVisitor,
  FragmentDefinitionNode,
  GraphQLNamedType,
  GraphQLOutputType,
  GraphQLSchema,
  SelectionSetNode,
  ValidationContext,
  ValidationRule,
} from "graphql";

/**
 * Rejects operations that select more than `maxCost` fields in total, where a
 * field selected underneath nested lists costs more than one.
 *
 * The depth cap in queryDepth.ts stops a query from nesting far enough to
 * amplify through the schema's cycles, but depth says nothing about breadth.
 * A document that stays two levels down can still fan out without bound:
 *
 *   { a0: campaigns { id } a1: campaigns { id } ... a999: campaigns { id } }
 *
 * Every alias is a separate root selection, so each one is a separate Prisma
 * query — a thousand of them from a query the depth rule waves through. The
 * same is true of a fragment spread reused across many selections. This rule
 * sums the total selected-field count (expanding fragments, counting each
 * alias, exempting introspection) and rejects the operation before any
 * resolver runs, exactly as the depth rule does.
 *
 * Hand-written and zero-dependency for the same reasons createMaxDepthRule is:
 * graphql-armor declares no peer range and this repo is on graphql 17, and a
 * validation rule is a documented graphql-js extension point that survives a
 * graphql bump more reliably than an unpinned package.
 */

/**
 * Assumed rows per list, applied once per *nested* list level.
 *
 * Counting every field as one unit measures the document; it does not measure
 * execution, because a field under two nested lists is resolved rows-times-rows
 * times. `Note.backlinks` returns `[Note!]!` and re-enters `Note`, so
 * `{ notes { backlinks { backlinks { backlinks { id } } } } }` is four field
 * names to this rule but a fourth power of the note graph at runtime. Pricing
 * each additional list level at this factor makes that shape expensive on
 * paper, in roughly the way it is expensive in practice.
 *
 * The multiplier applies only to a list *inside* another list: one list has
 * nothing beneath it to multiply, so its subtree is priced at face value.
 *
 * 10 rather than the repositories' 500-row MAX_LIST_RESULTS: this is a
 * deterrent on document shape, not a simulation. At 500 the app's own Notes
 * query — one nested list of linked entities under the note list — would price
 * out at thousands of units and have to be exempted, which is how cost rules
 * end up switched off. At 10 every operation apps/web sends stays under 200
 * against the 500 cap (queryCost.test.ts asserts this over the real
 * documents), while a third level of `backlinks` already costs over 1000.
 *
 * This is a supplement, not the guard: the shape-blind version of this attack —
 * legitimate-looking nesting over a maliciously dense note graph — is bounded
 * at runtime by graphql/executionBudget.ts, which counts real work rather than
 * assuming a row count.
 */
const NESTED_LIST_FAN_OUT = 10;

/**
 * What selecting a list field costs *for itself*, before anything under it.
 *
 * The first list level used to be entirely free, and that turned out to be
 * exploitable on its own — no nesting required. `notes(campaignId:)` returns up
 * to MAX_LIST_RESULTS (500) whole Notes, `content` included, so
 *
 *   { a0: notes(campaignId:"c"){content} … a249: notes(campaignId:"c"){content} }
 *
 * priced at 2 units per alias: exactly 500 for 250 aliases, which the rule
 * *accepts* (it rejects on `cost > maxCost`). Two levels deep, so the depth cap
 * says nothing; ~125k execution units against a 250k ceiling, so the budget
 * says nothing either. A root list is free only if you ignore that it returns
 * rows, and a caller may ask for it as many times as it likes.
 *
 * So a list field is charged its assumed row count — the same
 * NESTED_LIST_FAN_OUT the nesting multiplier assumes, applied consistently: a
 * list costs what a list yields, whether or not something sits underneath it.
 * The subtree of a *first* list level is still priced at face value; only the
 * list field itself got more expensive. That keeps the two knobs one number.
 *
 * The prices this actually produces, over every document apps/web sends
 * (asserted in queryCost.test.ts, and the reason this is a constant and not a
 * larger number): the heaviest is Notes at 189, then CampaignDiceRolls at 172
 * and Note at 93, against MAX_QUERY_COST of 500 — still better than 2.6x of
 * headroom on the worst one. The alias attack above now costs 11 per alias, so
 * 45 aliases fit where 250 did.
 *
 * 45 root lists is still 45 resolver calls, which is what the request-cache
 * memoization of the campaign-wide list reads (graphql/requestCache.ts) is for:
 * they collapse to a single database read of a single 500-row array. Pricing
 * bounds the document; memoization bounds the work it can buy.
 */
const LIST_FIELD_COST = NESTED_LIST_FAN_OUT;

/**
 * Root fields that walk a bounded *refill loop* — read a page, drop what the
 * viewer may not see, read again — so one selection can examine several pages
 * of rows and run per-row visibility checks, whatever it returns. Priced at
 * this flat rate instead of one unit, which is what made
 * `{ a1: campaignDiceRolls(...) { hasMore } ... a250: ... }` fit under
 * MAX_QUERY_COST while costing the database hundreds of queries per alias.
 * At 50 a document holds about ten of them; the app sends one at a time.
 */
export const REFILL_LOOP_FIELD_COST = 50;

const REFILL_LOOP_ROOT_FIELDS = new Set([
  "campaignDiceRolls",
  "campaignChatMessages",
  "campaignChatMessagesSince",
  "campaignChatRevisionsSince",
  "unreadChatCount",
  "searchCampaign",
]);

interface CostContext {
  readonly schema: GraphQLSchema;
  readonly fragments: Map<string, FragmentDefinitionNode>;
  /**
   * Each fragment's cost at multiplier 1, keyed by name and whether it is
   * spread inside a list. Cost is linear in the multiplier, and the only
   * other thing a spread's position changes is whether a list under it is
   * nested (`listDepth > 0`) — so those two inputs fully determine it.
   * Without the memo a fragment spread twice by a fragment spread twice by...
   * was walked 2^n times, holding validation (which runs before any auth
   * check) for seconds from a ~1KB document.
   */
  readonly fragmentCosts: Map<string, number>;
}

interface Frame {
  /** The type the selection set is being taken against, when it is known. */
  readonly parentType: GraphQLNamedType | undefined;
  /** How many units one field selected right here costs. */
  readonly multiplier: number;
  /** How many enclosing list fields this selection set sits under. */
  readonly listDepth: number;
  readonly activeSpreads: Set<string>;
}

export function createMaxCostRule(maxCost: number): ValidationRule {
  return function MaxCostRule(context: ValidationContext): ASTVisitor {
    const fragments = new Map<string, FragmentDefinitionNode>();

    for (const definition of context.getDocument().definitions) {
      if (definition.kind === Kind.FRAGMENT_DEFINITION) {
        fragments.set(definition.name.value, definition);
      }
    }

    const schema = context.getSchema();
    const costContext: CostContext = {
      schema,
      fragments,
      fragmentCosts: new Map(),
    };

    return {
      OperationDefinition(operation) {
        const cost = selectionSetCost(operation.selectionSet, costContext, {
          parentType: rootTypeFor(schema, operation.operation),
          multiplier: 1,
          listDepth: 0,
          activeSpreads: new Set(),
        });

        if (cost > maxCost) {
          const name = operation.name?.value;

          context.reportError(
            new GraphQLError(
              `Query selects ${cost} fields, which exceeds the maximum of ${maxCost}.`,
              {
                nodes: operation,
                extensions: {
                  code: "GRAPHQL_VALIDATION_FAILED",
                  ...(name ? { operationName: name } : {}),
                },
              },
            ),
          );
        }

        // The traversal above already counted this operation, fragment
        // spreads included; descending again would only re-count it.
        return false;
      },
    };
  };
}

function rootTypeFor(
  schema: GraphQLSchema,
  operation: "query" | "mutation" | "subscription",
): GraphQLNamedType | undefined {
  switch (operation) {
    case "mutation":
      return schema.getMutationType() ?? undefined;
    case "subscription":
      return schema.getSubscriptionType() ?? undefined;
    default:
      return schema.getQueryType() ?? undefined;
  }
}

/**
 * What this rule needs to know about a selected field's declared type: the
 * named type its sub-selections are taken against, and whether it is a list.
 *
 * Both are unknown for an unknown field, and for a selection on a union (which
 * carries no fields of its own). Those cases are left to the schema-validating
 * rules; here they simply fall back to a multiplier of one rather than
 * guessing.
 *
 * The catch covers a third case, and is the reason all three graphql-js
 * predicates are called behind one guard. They *throw* rather than return
 * false when handed a value produced by a second copy of the graphql package —
 * "Cannot use GraphQLObjectType from another module or realm" — which happens
 * whenever the schema was assembled against a differently-resolved graphql
 * than this module imported (a test runner's module resolution is the usual
 * way to end up there; the built server has one copy). A validation rule that
 * throws does not degrade gracefully: yoga masks it, so a plain "Cannot query
 * field" typo comes back to the caller as an INTERNAL_SERVER_ERROR. A type
 * that cannot be *inspected* is therefore treated exactly like one that cannot
 * be determined.
 */
interface FieldTypeInfo {
  readonly namedType: GraphQLNamedType | undefined;
  readonly isList: boolean;
}

const UNKNOWN_FIELD_TYPE: FieldTypeInfo = {
  namedType: undefined,
  isList: false,
};

/**
 * List fields that are not rows: small value lists computed from one row's
 * own data, which no amount of nesting turns into more database work.
 * Priced as a single value — no list charge and no multiplier — because
 * counting them as rows priced the app's own search query (whose excerpt is a
 * handful of `{text, matched}` segments per hit) to within a few units of
 * MAX_QUERY_COST, one added field away from breaking search for everyone.
 *
 * Keyed `Type.field`. Add an entry only for a list whose length is bounded by
 * the parent object itself, never by a query against other rows.
 */
const VALUE_LIST_FIELDS = new Set(["SearchHit.snippet"]);

function fieldTypeInfo(
  parentType: GraphQLNamedType | undefined,
  fieldName: string,
): FieldTypeInfo {
  try {
    if (!isObjectType(parentType) && !isInterfaceType(parentType)) {
      return UNKNOWN_FIELD_TYPE;
    }

    const type: GraphQLOutputType | undefined =
      parentType.getFields()[fieldName]?.type;

    if (type === undefined) {
      return UNKNOWN_FIELD_TYPE;
    }

    return {
      namedType: getNamedType(type),
      isList:
        isListType(getNullableType(type)) &&
        !VALUE_LIST_FIELDS.has(`${parentType.name}.${fieldName}`),
    };
  } catch {
    return UNKNOWN_FIELD_TYPE;
  }
}

function selectionSetCost(
  selectionSet: SelectionSetNode,
  costContext: CostContext,
  frame: Frame,
): number {
  let total = 0;

  for (const selection of selectionSet.selections) {
    switch (selection.kind) {
      case Kind.FIELD: {
        // Introspection is exempt, mirroring the depth rule: its shape is
        // fixed by the spec and graphql-js already bounds it (the standard
        // introspection query is large on its own), so counting it here would
        // mean a cost limit tuned for user queries silently breaking the IDE.
        // `__schema`/`__type` only: `__typename` is a plain field anyone can
        // repeat, and exempting it let `{ __typename ×5000 }` straight past
        // this rule into the quadratic OverlappingFieldsCanBeMerged pass.
        // Priced at one flat unit, not at the position's multiplier, because
        // urql's cache adds one to every selection set of every document the
        // app sends — it costs nothing to resolve, and multiplying it under
        // nested lists would price the app's own queries up for no reason.
        if (selection.name.value === "__typename") {
          total += 1;
          break;
        }
        if (
          selection.name.value === "__schema" ||
          selection.name.value === "__type"
        ) {
          break;
        }

        const { namedType, isList } = fieldTypeInfo(
          frame.parentType,
          selection.name.value,
        );

        // Each selected field costs one unit at this position's multiplier — a
        // list field costs LIST_FIELD_COST, because it stands for that many
        // rows rather than one value. An alias does not change either price:
        // `a: campaigns` and `b: campaigns` are two distinct selections, and it
        // is precisely alias-spam that this counts.
        total += frame.multiplier * (isList ? LIST_FIELD_COST : 1);

        if (
          frame.parentType?.name === "Query" &&
          REFILL_LOOP_ROOT_FIELDS.has(selection.name.value)
        ) {
          total += frame.multiplier * REFILL_LOOP_FIELD_COST;
        }

        if (!selection.selectionSet) {
          break;
        }

        // A list nested inside another multiplies everything below it; the
        // outermost list's subtree is priced at face value (see
        // NESTED_LIST_FAN_OUT).
        const multiplier =
          isList && frame.listDepth > 0
            ? frame.multiplier * NESTED_LIST_FAN_OUT
            : frame.multiplier;

        total += selectionSetCost(selection.selectionSet, costContext, {
          parentType: namedType,
          multiplier,
          listDepth: isList ? frame.listDepth + 1 : frame.listDepth,
          activeSpreads: frame.activeSpreads,
        });
        break;
      }

      // Inline fragments and named spreads are not fields themselves, so they
      // add no cost of their own; their selections are counted in place,
      // reached exactly where they are spread — and at the same multiplier,
      // since a spread does not move the selection anywhere.
      case Kind.INLINE_FRAGMENT: {
        total += selectionSetCost(selection.selectionSet, costContext, {
          ...frame,
          parentType: selection.typeCondition
            ? (costContext.schema.getType(selection.typeCondition.name.value) ??
              undefined)
            : frame.parentType,
        });
        break;
      }

      case Kind.FRAGMENT_SPREAD: {
        const name = selection.name.value;

        // A cyclic spread is separately rejected by NoFragmentCyclesRule, but
        // rules share one document and nothing orders that one first — so
        // without this guard a cyclic document would recurse forever here
        // during validation. An unknown spread is left to
        // KnownFragmentNamesRule. This matches the depth rule's guard exactly.
        if (frame.activeSpreads.has(name)) {
          break;
        }

        const fragment = costContext.fragments.get(name);

        if (!fragment) {
          break;
        }

        const insideList = frame.listDepth > 0;
        const key = `${name}|${insideList}`;
        let unitCost = costContext.fragmentCosts.get(key);

        if (unitCost === undefined) {
          frame.activeSpreads.add(name);
          unitCost = selectionSetCost(fragment.selectionSet, costContext, {
            ...frame,
            parentType:
              costContext.schema.getType(fragment.typeCondition.name.value) ??
              undefined,
            multiplier: 1,
            listDepth: insideList ? 1 : 0,
          });
          frame.activeSpreads.delete(name);
          costContext.fragmentCosts.set(key, unitCost);
        }

        total += frame.multiplier * unitCost;
        break;
      }
    }
  }

  return total;
}

/**
 * Root fields a single document may select at most once.
 *
 * The cost rule prices a refill-loop field at a flat rate, which still lets
 * about nine aliases of one into a document. For `searchCampaign` that is
 * nine full-text scans across five content types, each walking several refill
 * rounds and computing `ts_headline` over every returned row's text: seconds
 * of database CPU from one request, open to any member. No client needs more
 * than one search per request, so the rule simply refuses a second.
 */
export const SINGLE_USE_ROOT_FIELDS: ReadonlyMap<string, number> = new Map([
  ["searchCampaign", 1],
]);

export function createMaxFieldOccurrencesRule(
  limits: ReadonlyMap<string, number> = SINGLE_USE_ROOT_FIELDS,
): ValidationRule {
  return function MaxFieldOccurrencesRule(
    context: ValidationContext,
  ): ASTVisitor {
    const fragments = new Map<string, FragmentDefinitionNode>();

    for (const definition of context.getDocument().definitions) {
      if (definition.kind === Kind.FRAGMENT_DEFINITION) {
        fragments.set(definition.name.value, definition);
      }
    }

    // Per fragment, how many times it selects each limited field — memoized,
    // so a fragment spread many times is walked once.
    const fragmentCounts = new Map<string, Map<string, number>>();

    const countIn = (
      selectionSet: SelectionSetNode,
      active: Set<string>,
    ): Map<string, number> => {
      const counts = new Map<string, number>();
      const add = (name: string, n: number) =>
        counts.set(name, (counts.get(name) ?? 0) + n);

      for (const selection of selectionSet.selections) {
        if (selection.kind === Kind.FIELD) {
          if (limits.has(selection.name.value)) {
            add(selection.name.value, 1);
          }
          if (selection.selectionSet) {
            for (const [name, n] of countIn(selection.selectionSet, active)) {
              add(name, n);
            }
          }
        } else if (selection.kind === Kind.INLINE_FRAGMENT) {
          for (const [name, n] of countIn(selection.selectionSet, active)) {
            add(name, n);
          }
        } else {
          const name = selection.name.value;
          const fragment = fragments.get(name);
          if (!fragment || active.has(name)) {
            continue;
          }
          let inner = fragmentCounts.get(name);
          if (!inner) {
            active.add(name);
            inner = countIn(fragment.selectionSet, active);
            active.delete(name);
            fragmentCounts.set(name, inner);
          }
          for (const [field, n] of inner) {
            add(field, n);
          }
        }
      }

      return counts;
    };

    return {
      OperationDefinition(operation) {
        const counts = countIn(operation.selectionSet, new Set());

        for (const [field, count] of counts) {
          const limit = limits.get(field) ?? Infinity;
          if (count > limit) {
            context.reportError(
              new GraphQLError(
                `A request may select \`${field}\` at most ${limit} time(s); this one selects it ${count} times.`,
                {
                  nodes: operation,
                  extensions: { code: "GRAPHQL_VALIDATION_FAILED" },
                },
              ),
            );
          }
        }

        return false;
      },
    };
  };
}
