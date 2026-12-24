import {
  GraphQLError,
  defaultFieldResolver,
  getNamedType,
  isCompositeType,
  type GraphQLFieldResolver,
  type GraphQLResolveInfo,
} from "graphql";

import {
  MAX_EXECUTION_UNITS,
  MAX_SUBSCRIPTION_EVENT_UNITS,
} from "../config/env";
import type { RequestCache } from "./requestCache";

/**
 * Per-execution ceiling on how much work one GraphQL operation may cause.
 *
 * The validation rules in queryDepth.ts and queryCost.ts both measure the
 * *document*: how deep it nests, how many fields it names. Neither can see the
 * amplification, because the amplification lives in the data. `Note` re-enters
 * itself (`backlinks`, `linkedNotes`, and `linkedEntities -> Entity.backlinks`
 * -> `Note`), so a query that nests `backlinks` ten levels deep is depth 12 and
 * cost 12 — comfortably inside both caps — yet asks for one resolver call per
 * *path* through the note graph. Against twenty notes that each link the other
 * twenty (well under the 200-link-per-note cap), that is 20^10 calls from a
 * single authenticated request, launched concurrently by graphql-js. The
 * process dies long before the query finishes.
 *
 * Caching cannot fix that on its own — requestCache.ts collapses the database
 * side to one read per distinct note, but the resolver still runs once per
 * path, and it is the path count that is exponential. Nor can a repository
 * `take` cap: it bounds each level's width, not the number of levels
 * multiplied together. The only guard that closes the class is counting the
 * work as it happens and stopping.
 *
 * What a unit is: one object-returning field resolved, plus one per object
 * that field yields. That deliberately prices the two things that compound —
 * how many times we descend, and how wide each descent is. Leaf fields (String,
 * ID, enums, JSON) are free: they read a property off an object that has
 * already been paid for and produce nothing to recurse from, so counting them
 * would only make the ceiling sensitive to how many scalars a client happened
 * to select. The number of leaf resolutions is in any case already bounded by
 * the objects that carry them times MAX_QUERY_COST.
 *
 * The budget is charged at both ends of a resolver — one unit on entry, one per
 * element on return — so the cost of a level is paid *before* the level below
 * it is scheduled. That is what keeps the refusal cheap: by the time the
 * ceiling is crossed, the fan-out that would have followed was already priced
 * and is never launched.
 */
export class ExecutionBudget {
  private units = 0;
  private maxUnits: number;

  constructor(limit: number = MAX_EXECUTION_UNITS) {
    this.maxUnits = limit;
  }

  /** Units consumed so far by the current execution. Exposed for tests. */
  get spent(): number {
    return this.units;
  }

  /** The ceiling currently in force — see reset(). Exposed for tests. */
  get limit(): number {
    return this.maxUnits;
  }

  /**
   * Charge `units` against the budget, throwing once the ceiling is crossed.
   *
   * A GraphQLError rather than a plain Error on purpose: graphql-yoga masks
   * anything else as "Unexpected error.", and a client that just asked for too
   * much needs to be told that, not handed a 500-shaped mystery. The code is
   * its own rather than BAD_USER_INPUT for the reason RateLimitError has its
   * own in graphql/errors.ts — the request was well-formed, there was simply
   * too much of it, and a client that wants to narrow its query has to be able
   * to tell the two apart.
   */
  spend(units: number): void {
    this.units += units;

    if (this.units > this.maxUnits) {
      throw new GraphQLError(
        `Query exceeded the maximum execution budget of ${this.maxUnits} units. ` +
          `Select fewer nested list fields or fewer levels of them.`,
        { extensions: { code: "EXECUTION_BUDGET_EXCEEDED" } },
      );
    }
  }

  /**
   * Zero the counter for a new execution, optionally under a new ceiling.
   *
   * Needed because a subscription's context is created once and then lives for
   * the whole SSE connection (see graphql/context.ts), while every published
   * event is a *separate* execution against it. Without a reset, a stream that
   * stayed open long enough would accumulate its way to the ceiling and be
   * killed for the crime of being long-lived — a false positive with no upper
   * bound on how likely it gets. See withExecutionBudget below for where this
   * is called from.
   *
   * `limit` exists because resetting to the *request* ceiling turns that
   * false-positive fix into an amplifier: it makes MAX_EXECUTION_UNITS a
   * per-event allowance while nothing bounds how many events an attacker can
   * cause, so one cheap publish (rollDice) times MAX_SUBSCRIPTIONS_PER_USER
   * open streams buys millions of resolver invocations. Subscription events
   * therefore reset to their own, far smaller ceiling — see
   * MAX_SUBSCRIPTION_EVENT_UNITS in config/env.ts for how it was picked.
   */
  reset(limit: number = this.maxUnits): void {
    this.units = 0;
    this.maxUnits = limit;
  }
}

/**
 * The slice of GraphQLContext this module needs. Declared structurally rather
 * than importing GraphQLContext because context.ts imports *this* module to
 * construct the budget, and a type-only edge back would still be a cycle worth
 * avoiding for a single property.
 */
interface BudgetedContext {
  executionBudget?: ExecutionBudget;
  requestCache?: RequestCache;
  /**
   * Mints a replacement for `requestCache`. Supplied by createContext, which
   * is the only place that holds the services the cache is built from.
   */
  createRequestCache?: () => RequestCache;
}

type AnyResolver = GraphQLFieldResolver<unknown, BudgetedContext>;

/** A `{ subscribe, resolve? }` field entry, as the Subscription maps use. */
interface SubscriptionField {
  subscribe: unknown;
  resolve?: AnyResolver;
}

function isSubscriptionField(value: unknown): value is SubscriptionField {
  return typeof value === "object" && value !== null && "subscribe" in value;
}

function isPromise(value: unknown): value is Promise<unknown> {
  return typeof (value as Promise<unknown> | null)?.then === "function";
}

/**
 * Whether resolving this field can produce new objects to descend from — i.e.
 * whether it is on the axis the budget exists to bound. `getNamedType` unwraps
 * the list/non-null wrappers so `[Note!]!` and `Note` are treated alike; the
 * width of the list is charged separately, from the result.
 */
function amplifies(info: GraphQLResolveInfo): boolean {
  return isCompositeType(getNamedType(info.returnType));
}

function budgeted(resolver: AnyResolver): AnyResolver {
  return (parent, args, context, info) => {
    // Leaf fields are free, and the check is deliberately made here rather
    // than at wrap time: a resolver map is a plain object with no type
    // information attached, whereas `info` carries the schema's own answer.
    if (!amplifies(info)) {
      return resolver(parent, args, context, info);
    }

    const budget = context?.executionBudget;

    // Defensive: every request-scoped context is built by createContext, which
    // always supplies one. A caller that assembled a context by hand (a unit
    // test driving the schema directly) simply goes uncounted rather than
    // crashing on a missing collaborator.
    if (!budget) {
      return resolver(parent, args, context, info);
    }

    // One unit for descending into this field...
    budget.spend(1);

    const charge = (result: unknown): unknown => {
      // ...and one per object it yields, charged before graphql-js schedules
      // the level below. A single object costs nothing extra; the unit above
      // already covered it.
      if (Array.isArray(result)) {
        budget.spend(result.length);
      }

      return result;
    };

    const result = resolver(parent, args, context, info);

    return isPromise(result) ? result.then(charge) : charge(result);
  };
}

/**
 * The same wrapper for a subscription's payload resolver, plus the per-event
 * state reset. graphql-js runs one execution per published event against the
 * connection's single context, and this resolver is the root field of every one
 * of them — so it is exactly the point at which a new execution begins, and the
 * only place that can give one the clean slate an ordinary request gets from
 * createContext.
 *
 * Two things are reset here:
 *
 *  - the execution budget (see ExecutionBudget.reset), so a long-lived stream
 *    is not slowly starved — under the *subscription* ceiling, not the request
 *    one, so the reset does not become an amplifier;
 *
 *  - the RequestCache, because authorization decisions are read through it. A
 *    subscription is ONE request for the whole life of its SSE connection, so a
 *    per-request cache is a per-*connection* cache: the campaign entity roster
 *    that diceRolls/graphql/guards.ts filters rolls against, the notes that
 *    Entity.backlinks returns, and the membership row every guard checks would
 *    all stay frozen at whatever they were when the first event arrived. An NPC
 *    flipped PUBLIC -> STORYTELLER, a note tightened SHARED -> PRIVATE or a
 *    member demoted mid-stream would keep being served to a subscriber for
 *    hours. subscriptionAuth.ts and pluginState/graphql/guards.ts each dodged
 *    this by bypassing the cache on their own path; resetting it here fixes the
 *    class rather than the two known instances, and incidentally stops a busy
 *    connection's cache from growing without bound.
 *
 * The context object is *mutated* rather than replaced: graphql-js hands every
 * resolver in an execution the same `contextValue` reference it was given, so
 * assigning the new cache onto that object is what makes the whole event's
 * resolvers — the root resolve here and every field below it — see it. Handing
 * a fresh object down instead would be invisible to all of them.
 */
function budgetedSubscriptionResolve(resolver: AnyResolver): AnyResolver {
  const wrapped = budgeted(resolver);

  return (parent, args, context, info) => {
    context?.executionBudget?.reset(MAX_SUBSCRIPTION_EVENT_UNITS);

    if (context?.createRequestCache) {
      context.requestCache = context.createRequestCache();
    }

    return wrapped(parent, args, context, info);
  };
}

type ResolverMap = Record<string, unknown>;

/**
 * Wrap every field resolver in the given maps so each one is charged against
 * the requesting context's budget.
 *
 * Applied once, in schema.ts, over the maps the modules export — rather than
 * asking each resolver to remember to count itself, which is the kind of
 * discipline that holds until the next module is added. The maps are plain
 * objects of functions (plus `{ subscribe, resolve }` entries for
 * subscriptions and scalar/enum entries that are not field maps at all), so
 * anything that is not one of those two resolver shapes is passed through
 * untouched.
 */
export function withExecutionBudget<T extends object>(
  resolverMaps: readonly T[],
): T[] {
  return resolverMaps.map((map) => {
    const wrappedMap: ResolverMap = {};

    for (const [typeName, fields] of Object.entries(map)) {
      // Scalars (JSONScalar) and anything else that isn't a plain field map
      // have no resolvers to wrap.
      if (
        typeof fields !== "object" ||
        fields === null ||
        Object.getPrototypeOf(fields) !== Object.prototype
      ) {
        wrappedMap[typeName] = fields;
        continue;
      }

      const wrappedFields: ResolverMap = {};

      for (const [fieldName, value] of Object.entries(fields as ResolverMap)) {
        if (typeof value === "function") {
          wrappedFields[fieldName] = budgeted(value as AnyResolver);
        } else if (isSubscriptionField(value)) {
          wrappedFields[fieldName] = {
            ...value,
            // graphql-js falls back to defaultFieldResolver when a
            // subscription defines no `resolve`; substituting it explicitly
            // keeps the per-event reset in place for a future subscription
            // that only needs `subscribe`, with the same semantics it would
            // have had unwrapped.
            resolve: budgetedSubscriptionResolve(
              value.resolve ?? defaultFieldResolver,
            ),
          };
        } else {
          wrappedFields[fieldName] = value;
        }
      }

      wrappedMap[typeName] = wrappedFields;
    }

    // The wrapper preserves every key and every field's call signature, so the
    // result is the same resolver-map shape it was handed; the cast is only
    // because that fact is not expressible while iterating the map generically.
    return wrappedMap as T;
  });
}
