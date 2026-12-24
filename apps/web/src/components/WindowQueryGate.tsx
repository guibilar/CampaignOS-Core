import type { ReactElement } from "react";
import type { CombinedError } from "urql";
import { EmptyState } from "@campaignos/ui";

import { formatGraphQLError } from "../lib/graphqlError";

export interface WindowQueryGateOptions {
  fetching: boolean;
  error: CombinedError | undefined;
  // Fills "Loading {noun}…" — e.g. "notes", "timeline".
  noun: string;
  // Fills "Unable to load {errorNoun}." when the noun reads differently with
  // an article — e.g. loading "map" but unable to load "the map". Defaults
  // to noun.
  errorNoun?: string;
  // Replaces that sentence outright, for a surface where failing to load is
  // routinely something other than a fault — EventWindow's query throws
  // FORBIDDEN for a Player on an event the Storyteller has since hidden, and
  // "Unable to load the event." would be a worse account of that than "you
  // can no longer view this".
  errorFallback?: string;
}

// The loading/error gate every data window opens with. Deliberately a plain
// lowercase function, not a component: it runs no hooks and returns either
// the gate element or null, so callers keep their own hooks (including
// useWindowChromeSync) above it and early-return without disturbing hook
// order:
//
//   useWindowChromeSync(fetching, refetch);
//   const gate = windowQueryGate({ fetching, error, noun: "notes" });
//   if (gate) return gate;
export function windowQueryGate({
  fetching,
  error,
  noun,
  errorNoun = noun,
  errorFallback = `Unable to load ${errorNoun}.`,
}: WindowQueryGateOptions): ReactElement | null {
  if (fetching) {
    return (
      <EmptyState role="status" aria-live="polite">
        Loading {noun}…
      </EmptyState>
    );
  }

  if (error) {
    return (
      <EmptyState>{formatGraphQLError(error) ?? errorFallback}</EmptyState>
    );
  }

  return null;
}
