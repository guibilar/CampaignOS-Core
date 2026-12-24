import { ValidationError } from "@campaignos/domain";

// A relationship type a plugin contributes to the type-suggestion list
// (see apps/web's relationshipTypeSuggestions.ts) — `Relationship.type`
// itself stays a free string in core, this just documents/labels one.
export interface RelationshipTypeDefinition {
  type: string;
  label: string;
  description?: string | null;
  // e.g. "LEADS" <-> "LED_BY" — informational only, core doesn't enforce it.
  inverseOf?: string | null;
}

export function validateRelationshipTypeDefinition(
  definition: RelationshipTypeDefinition,
): void {
  if (!definition.type.trim()) {
    throw new ValidationError(
      "Relationship type definition's type is required.",
    );
  }

  if (!definition.label.trim()) {
    throw new ValidationError(
      `Relationship type '${definition.type}' is missing a label.`,
    );
  }
}
