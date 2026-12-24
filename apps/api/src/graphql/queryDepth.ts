import { GraphQLError, Kind } from "graphql";
import type {
  ASTVisitor,
  FragmentDefinitionNode,
  SelectionSetNode,
  ValidationContext,
  ValidationRule,
} from "graphql";

/**
 * Rejects operations nested deeper than `maxDepth`.
 *
 * The schema is heavily cyclic — Entity has relationships whose target is an
 * Entity, Note resolves an entity which resolves its notes — so a single
 * accepted document can otherwise be amplified into an unbounded fan-out of
 * Prisma queries. Depth is capped at parse/validate time, before a single
 * resolver (and therefore a single query) runs.
 *
 * Hand-written rather than pulled from graphql-armor: that package declares
 * no peer range and this repo is on graphql 17, and the official
 * `@graphql-yoga/plugin-disable-introspection` we'd otherwise pair it with
 * peers on ^15 || ^16. A validation rule is a documented graphql-js
 * extension point, so the zero-dependency version is both smaller and less
 * likely to break on the next graphql bump.
 */
export function createMaxDepthRule(maxDepth: number): ValidationRule {
  return function MaxDepthRule(context: ValidationContext): ASTVisitor {
    const fragments = new Map<string, FragmentDefinitionNode>();

    for (const definition of context.getDocument().definitions) {
      if (definition.kind === Kind.FRAGMENT_DEFINITION) {
        fragments.set(definition.name.value, definition);
      }
    }

    return {
      OperationDefinition(operation) {
        const depth = selectionSetDepth(
          operation.selectionSet,
          fragments,
          new Set(),
          new Map(),
        );

        if (depth > maxDepth) {
          const name = operation.name?.value;

          context.reportError(
            new GraphQLError(
              `Query is nested ${depth} levels deep, which exceeds the maximum of ${maxDepth}.`,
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

        // The traversal above already covered this operation, including
        // through its fragment spreads. Descending again would only
        // re-measure the same selections.
        return false;
      },
    };
  };
}

// `fragmentDepths` memoizes each fragment's depth. A fragment's depth does not
// depend on where it is spread, and without the memo a fragment spread twice
// by a fragment spread twice by... was walked 2^n times: a ~1KB document of
// 22 such fragments held validation — which runs before any auth check — for
// seconds, and every extra fragment doubled it.
function selectionSetDepth(
  selectionSet: SelectionSetNode,
  fragments: Map<string, FragmentDefinitionNode>,
  activeSpreads: Set<string>,
  fragmentDepths: Map<string, number>,
): number {
  let deepest = 0;

  for (const selection of selectionSet.selections) {
    switch (selection.kind) {
      case Kind.FIELD: {
        // Introspection is exempt. Its shape is fixed by the spec — the
        // standard introspection query GraphiQL sends is itself ~11 levels
        // deep — and graphql-js already caps it with the
        // MaxIntrospectionDepthRule that ships in specifiedRules. Counting
        // it here would mean a depth limit tuned for user queries silently
        // breaking the IDE in development.
        if (selection.name.value.startsWith("__")) {
          break;
        }

        const childDepth = selection.selectionSet
          ? selectionSetDepth(
              selection.selectionSet,
              fragments,
              activeSpreads,
              fragmentDepths,
            )
          : 0;

        deepest = Math.max(deepest, 1 + childDepth);
        break;
      }

      // Neither inline fragments nor named spreads are a level of their own:
      // `entity { ... on Entity { name } }` selects name one level deep, not
      // two. They pass their own depth straight through.
      case Kind.INLINE_FRAGMENT: {
        deepest = Math.max(
          deepest,
          selectionSetDepth(
            selection.selectionSet,
            fragments,
            activeSpreads,
            fragmentDepths,
          ),
        );
        break;
      }

      case Kind.FRAGMENT_SPREAD: {
        const name = selection.name.value;

        // A cyclic spread is separately rejected by NoFragmentCyclesRule,
        // but rules all run against the same document and nothing orders
        // that one before this one — so without this guard a cyclic
        // document would hang the process during validation rather than
        // being reported. An unknown spread is likewise left to
        // KnownFragmentNamesRule.
        if (activeSpreads.has(name)) {
          break;
        }

        const fragment = fragments.get(name);

        if (!fragment) {
          break;
        }

        const known = fragmentDepths.get(name);
        if (known !== undefined) {
          deepest = Math.max(deepest, known);
          break;
        }

        activeSpreads.add(name);
        const fragmentDepth = selectionSetDepth(
          fragment.selectionSet,
          fragments,
          activeSpreads,
          fragmentDepths,
        );
        activeSpreads.delete(name);
        fragmentDepths.set(name, fragmentDepth);
        deepest = Math.max(deepest, fragmentDepth);
        break;
      }
    }
  }

  return deepest;
}
