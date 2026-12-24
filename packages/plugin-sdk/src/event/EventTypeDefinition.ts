import { ValidationError } from "@campaignos/domain";

// An event type a plugin contributes (a duel, an
// eclipse) — `Event` in core has no
// `type` field yet; this is the vocabulary a future one would draw from.
export interface EventTypeDefinition {
  type: string;
  label: string;
  description?: string | null;
}

export function validateEventTypeDefinition(
  definition: EventTypeDefinition,
): void {
  if (!definition.type.trim()) {
    throw new ValidationError("Event type definition's type is required.");
  }

  if (!definition.label.trim()) {
    throw new ValidationError(
      `Event type '${definition.type}' is missing a label.`,
    );
  }
}
