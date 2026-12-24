import type { MapVisibility } from "../gql/graphql";

/** The picker options every map form offers, in the same order. */
export const MAP_VISIBILITY_OPTIONS: ReadonlyArray<[MapVisibility, string]> = [
  ["PUBLIC", "Public — the whole campaign"],
  ["STORYTELLER", "Storyteller only"],
];

/** The tooltip/label that marks a hidden map, pin or territory for writers. */
export const STORYTELLER_ONLY_LABEL = "Storyteller only";

/**
 * The visibility a new pin or territory starts at.
 *
 * Starts hidden only when the linked entity isn't PUBLIC — a pin labelled
 * with a secret location is that secret. A pin drawn on a hidden map starts
 * PUBLIC: the map already hides it, and a hidden default there would leave a
 * prepped map empty for players the moment it is revealed, which is the
 * opposite of what revealing a map is for. Only a default: the writer can
 * still pick either.
 */
export function defaultFeatureVisibility(
  linkedEntityVisibility: string | null | undefined,
): MapVisibility {
  if (linkedEntityVisibility && linkedEntityVisibility !== "PUBLIC") {
    return "STORYTELLER";
  }
  return "PUBLIC";
}

export function isHiddenFromPlayers(
  // A plain string too: MapCanvas's feature shapes aren't typed by codegen.
  visibility: MapVisibility | string | null | undefined,
): boolean {
  return visibility === "STORYTELLER";
}
