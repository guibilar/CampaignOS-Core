import type { RelationshipTypeDefinition } from "@campaignos/plugin-sdk";

import type { EntityCategory } from "../gql/graphql";
import { normalizeType } from "./relationshipDirection";

// Relationship.type stays a free, unvalidated string at the API layer (KAN-41)
// so a plugin (e.g. Lanternfall's KEEPS_LAMP_FOR) can define its own values
// with no core migration — this is a client-only suggestion list, not
// validation. Keyed by an unordered category pair since most of these read
// naturally in either direction (an Ally/Enemy edge, a MemberOf edge).
const SUGGESTIONS_BY_PAIR: Record<string, string[]> = {
  "CHARACTER|CHARACTER": ["Ally", "Enemy", "Parent", "Child"],
  "CHARACTER|ORGANIZATION": ["MemberOf"],
  "CHARACTER|ITEM": ["Owns"],
};

function pairKey(a: EntityCategory, b: EntityCategory): string {
  return [a, b].sort().join("|");
}

export interface RelationshipTypeSuggestionSources {
  sourceCategory?: EntityCategory;
  targetCategory?: EntityCategory;
  /**
   * Every `type` already authored in this campaign. These matter most: they
   * are the vocabulary the table is actually using, and offering them back is
   * what stops "Ally"/"ally"/"Allies" accumulating as three distinct types —
   * which the graph then colours separately and the faction filter lists
   * separately, since `type` is a free string with no canonical form.
   */
  campaignTypes?: readonly string[];
  /** Types the loaded plugins declare (see pluginUI.ts). */
  pluginTypes?: readonly RelationshipTypeDefinition[];
}

/**
 * Suggestions for the form's type field, most contextually relevant first:
 * values that fit this exact pair of categories, then whatever the campaign
 * already uses, then the plugins' vocabulary.
 *
 * Deduped case- and separator-insensitively (`normalizeType`), with the first
 * spelling seen winning — so the campaign's own casing survives rather than
 * being displaced by a table entry that differs only in shape.
 */
export function suggestRelationshipTypes({
  sourceCategory,
  targetCategory,
  campaignTypes = [],
  pluginTypes = [],
}: RelationshipTypeSuggestionSources): string[] {
  const pairTypes =
    sourceCategory && targetCategory
      ? (SUGGESTIONS_BY_PAIR[pairKey(sourceCategory, targetCategory)] ?? [])
      : [];

  // The campaign's spelling of each type, so it wins even where a pair
  // suggestion comes first in the order — "first seen wins" alone let the
  // table's "Ally" displace a campaign's "ally", inviting the duplicate this
  // list exists to prevent.
  const campaignSpelling = new Map<string, string>();
  for (const type of campaignTypes) {
    const trimmed = type.trim();
    const key = normalizeType(trimmed);
    if (trimmed && !campaignSpelling.has(key)) {
      campaignSpelling.set(key, trimmed);
    }
  }

  const seen = new Set<string>();
  const suggestions: string[] = [];

  for (const type of [
    ...pairTypes,
    ...campaignTypes,
    ...pluginTypes.map((definition) => definition.type),
  ]) {
    const trimmed = type.trim();
    const key = normalizeType(trimmed);
    if (!trimmed || seen.has(key)) {
      continue;
    }
    seen.add(key);
    suggestions.push(campaignSpelling.get(key) ?? trimmed);
  }

  return suggestions;
}

/**
 * The campaign's existing spelling of `type`, when it already has one.
 *
 * Picking "Ally" from the suggestion list and typing "ally" by hand should
 * reach the database as the same type; the datalist alone can't do that,
 * since it never stops the user typing whatever they like. Returns the input
 * trimmed but otherwise untouched when nothing matches — a genuinely new type
 * is always allowed.
 */
export function canonicalizeRelationshipType(
  type: string,
  knownTypes: readonly string[],
): string {
  const trimmed = type.trim();
  const key = normalizeType(trimmed);

  if (!key) {
    return trimmed;
  }

  return knownTypes.find((known) => normalizeType(known) === key) ?? trimmed;
}
