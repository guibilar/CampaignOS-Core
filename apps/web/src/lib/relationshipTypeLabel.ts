import type { RelationshipTypeDefinition } from "@campaignos/plugin-sdk";

import { normalizeType } from "./relationshipDirection";

/**
 * Normalized `type` -> the wording to show for it. Plugins already declare a
 * human `label` next to every type they ship ("Commanded by" for
 * `COMMANDED_BY`); nothing read it, so the UI printed the raw constant.
 */
export type RelationshipLabelLookup = ReadonlyMap<string, string>;

const NO_LABELS: RelationshipLabelLookup = new Map();

export function buildRelationshipLabelLookup(
  pluginTypes: readonly RelationshipTypeDefinition[] = [],
): RelationshipLabelLookup {
  const lookup = new Map<string, string>();
  for (const definition of pluginTypes) {
    const label = definition.label?.trim();
    if (label) {
      lookup.set(normalizeType(definition.type), label);
    }
  }
  return lookup;
}

// Splits a camelCase/PascalCase run into its words: "MemberOf" -> [Member, Of],
// "OwnedByNPC" -> [Owned, By, NPC]. A run with no case boundary comes back
// whole, so this is safe to apply to anything.
function splitCamelCase(word: string): string[] {
  return (
    word
      .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
      // An acronym butting into a following word ("NPCOwner" -> "NPC Owner").
      .replace(/([A-Z]+)([A-Z][a-z])/g, "$1 $2")
      .split(" ")
      .filter(Boolean)
  );
}

function capitalizeFirst(text: string): string {
  return text.charAt(0).toUpperCase() + text.slice(1);
}

/**
 * A machine-shaped type read out loud: "COMMANDED_BY" -> "Commanded by",
 * "MemberOf" -> "Member of".
 *
 * `Relationship.type` is a free string (KAN-41) and a Storyteller types it by
 * hand, so this only reshapes values that are *visibly* written for a machine —
 * SCREAMING_SNAKE, ALL CAPS, or a camel/Pascal run. Anything else keeps the
 * words exactly as authored (only its first letter is capitalized), because
 * lowercasing "Knows Marcus Well" down to "Knows marcus well" would be
 * mangling a phrase somebody deliberately wrote.
 *
 * Hyphens are deliberately not treated as separators: "ex-lover" is one word
 * far more often than "EX-LOVER" is a type name.
 */
export function humanizeRelationshipType(type: string): string {
  const trimmed = type.trim();
  if (!trimmed) {
    return "";
  }

  const chunks = trimmed.split(/[\s_]+/).filter(Boolean);
  const words = chunks.flatMap(splitCamelCase);

  if (words.length === 0) {
    return trimmed;
  }

  // Whitespace on its own is not a tell — "owes money to" is already prose.
  const screaming = trimmed === trimmed.toUpperCase();
  const machineShaped =
    screaming || trimmed.includes("_") || words.length > chunks.length;

  if (!machineShaped) {
    return capitalizeFirst(trimmed);
  }

  const spelled = words
    .map((word) =>
      // A genuine acronym inside a mixed-case type ("NPC" in "OwnedByNPC")
      // survives; inside an all-caps type every word is caps, so there is
      // nothing to tell an acronym from an ordinary word and all of them go
      // lowercase.
      !screaming && word.length > 1 && word === word.toUpperCase()
        ? word
        : word.toLowerCase(),
    )
    .join(" ");

  return capitalizeFirst(spelled);
}

/**
 * What to show the reader in place of a raw `Relationship.type`. A plugin's
 * own declared label wins; everything else falls back to
 * `humanizeRelationshipType`.
 *
 * Display only — the stored value never changes, so colours, grouping and the
 * faction filter all keep keying off the authored string.
 */
export function relationshipTypeLabel(
  type: string,
  lookup: RelationshipLabelLookup = NO_LABELS,
): string {
  const trimmed = type.trim();
  return (
    lookup.get(normalizeType(trimmed)) ?? humanizeRelationshipType(trimmed)
  );
}

/**
 * Labels for a set of types listed side by side, keyed by the stored type.
 *
 * Two spellings of the same idea are two distinct types (`type` is free text:
 * "MEMBER_OF" typed once and "MemberOf" typed months later are separate values
 * the graph colours and filters separately) — and they read identically once
 * humanized. In a list of nothing but types, like the graph's affiliation
 * picker, that leaves two checkboxes with the same name and different ticks.
 * A collision gets its stored value back for exactly as long as the collision
 * lasts; a label with no rival stays clean.
 */
export function buildRelationshipTypeLabels(
  types: readonly string[],
  lookup: RelationshipLabelLookup = NO_LABELS,
): ReadonlyMap<string, string> {
  const distinct = [...new Set(types)];
  const counts = new Map<string, number>();

  for (const type of distinct) {
    const label = relationshipTypeLabel(type, lookup);
    counts.set(label, (counts.get(label) ?? 0) + 1);
  }

  return new Map(
    distinct.map((type) => {
      const label = relationshipTypeLabel(type, lookup);
      return [
        type,
        (counts.get(label) ?? 0) > 1 ? `${label} (${type})` : label,
      ];
    }),
  );
}
