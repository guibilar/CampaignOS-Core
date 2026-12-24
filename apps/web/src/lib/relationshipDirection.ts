import type { RelationshipTypeDefinition } from "@campaignos/plugin-sdk";

/**
 * Which end of a directed edge the entity whose page we're on sits at.
 * "outgoing" means it is the relationship's source.
 */
export type RelationshipDirection = "outgoing" | "incoming";

/**
 * Normalized `type` -> normalized inverse `type`. Lookups go through
 * `normalizeType` so "MemberOf", "member_of" and "MEMBER OF" all land on one
 * entry — `Relationship.type` is a free string (KAN-41), so the same idea
 * reaches the database spelled several ways.
 */
export type InverseLookup = ReadonlyMap<string, string>;

// Strips case and separators so only the letters and digits matter — in
// any script: an ASCII-only class would drop the "ã" in "Irmã" and fold it
// onto "Irmão".
export function normalizeType(type: string): string {
  return type.toLowerCase().replace(/[^\p{L}\p{N}]/gu, "");
}

// Pairs core ships with. Each is written once and registered both ways below,
// so a table entry can't drift out of sync with its own mirror image.
//
// The symmetric ones (an ally's ally is an ally) are listed as their own
// inverse: they read identically from both ends, and saying so explicitly is
// what stops them falling into the "unknown, don't guess" branch and picking
// up an "incoming" marker they don't need.
const CORE_INVERSE_PAIRS: ReadonlyArray<readonly [string, string]> = [
  ["Parent", "Child"],
  ["Owns", "OwnedBy"],
  ["MemberOf", "HasMember"],
  ["Leads", "LedBy"],
  ["Commands", "CommandedBy"],
  ["Advises", "AdvisedBy"],
  ["LocatedAt", "Contains"],
  ["Mentor", "Student"],
  ["Employs", "WorksFor"],
  ["CreatedBy", "Created"],
  // Symmetric.
  ["Ally", "Ally"],
  ["Enemy", "Enemy"],
  ["Rival", "Rival"],
  ["Sibling", "Sibling"],
  ["Spouse", "Spouse"],
  ["Friend", "Friend"],
];

function addPair(
  lookup: Map<string, string>,
  type: string,
  inverse: string,
): void {
  lookup.set(normalizeType(type), inverse);
  if (normalizeType(inverse) !== normalizeType(type)) {
    lookup.set(normalizeType(inverse), type);
  }
}

export const CORE_INVERSE_LOOKUP: InverseLookup = (() => {
  const lookup = new Map<string, string>();
  for (const [type, inverse] of CORE_INVERSE_PAIRS) {
    addPair(lookup, type, inverse);
  }
  return lookup;
})();

/**
 * Core's table plus whatever the loaded plugins declare, plugins winning on a
 * collision — a game system that means something specific by "Mentor"/"Pupil"
 * should be able to say so without core having to know about it.
 *
 * Only the plugin's own `type -> inverseOf` direction is registered here, not
 * the mirror: a plugin that wants both ways declares both entries (as
 * `packages/lantern-plugin/src/campaign/relationshipTypes.ts` does).
 * Auto-mirroring would silently overwrite a second definition the plugin
 * deliberately spelled out differently.
 */
export function buildInverseLookup(
  pluginTypes: readonly RelationshipTypeDefinition[] = [],
): InverseLookup {
  const lookup = new Map(CORE_INVERSE_LOOKUP);
  for (const definition of pluginTypes) {
    if (definition.inverseOf) {
      lookup.set(normalizeType(definition.type), definition.inverseOf);
    }
  }
  return lookup;
}

export interface RelationshipDescription {
  /** How the relationship reads from this entity's end. */
  label: string;
  /**
   * True when `label` is the inverse rather than the authored type — the
   * caller doesn't need an extra "incoming" marker in that case, because the
   * wording already carries the direction.
   */
  inverted: boolean;
}

/**
 * How a directed relationship reads from one end of it.
 *
 * The stored edge is always source -> target, but an entity's Relationships
 * tab lists edges pointing both ways and used to render the bare `type` for
 * both — so a Parent edge read "Parent" on the parent's page *and* on the
 * child's. Every asymmetric type was ambiguous.
 *
 * Outgoing keeps the authored type. Incoming uses the inverse when one is
 * known. When it isn't, this never guesses a wording: it returns the authored
 * type with `inverted: false`, and the caller marks the row as incoming
 * instead. A wrong phrasing is worse than a plain arrow.
 */
export function describeRelationship(
  type: string,
  direction: RelationshipDirection,
  lookup: InverseLookup = CORE_INVERSE_LOOKUP,
): RelationshipDescription {
  if (direction === "outgoing") {
    return { label: type, inverted: false };
  }

  const inverse = lookup.get(normalizeType(type));

  if (inverse === undefined) {
    return { label: type, inverted: false };
  }

  // A symmetric type is its own inverse, so nothing about the wording
  // changes — but it isn't ambiguous either, so it counts as inverted and
  // the row skips the incoming marker.
  return { label: inverse, inverted: true };
}
