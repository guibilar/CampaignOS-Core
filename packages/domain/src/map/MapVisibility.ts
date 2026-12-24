// Who may see a map, a pin or a territory. Two levels, Event's pair rather than
// Entity's three: none of the three aggregates has an owner column, so a
// PRIVATE tier would have nothing to scope itself to (see EventVisibility).
//
// A pin or territory is only as visible as the map it sits on — see
// permission/MapAccess.ts, which is the one place that combines the two.
export enum MapVisibility {
  /** Every campaign member, Players and Observers included. */
  PUBLIC = "PUBLIC",
  /** Owner, Storyteller and Co-Storyteller only. */
  STORYTELLER = "STORYTELLER",
}

/**
 * Rehydrate guard: an unrecognised stored value reads as STORYTELLER rather
 * than throwing (which would take a whole map's list read down with one row)
 * or as PUBLIC (which would fail open).
 */
export function normalizeMapVisibility(value: string): MapVisibility {
  return value === MapVisibility.PUBLIC
    ? MapVisibility.PUBLIC
    : MapVisibility.STORYTELLER;
}
