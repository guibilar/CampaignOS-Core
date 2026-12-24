import type {
  EntityFieldSchema,
  EntityFieldValue,
} from "@campaignos/plugin-sdk";

function isBlank(value: EntityFieldValue | undefined): boolean {
  return (
    value === null ||
    value === undefined ||
    (typeof value === "string" && value.trim() === "")
  );
}

/**
 * The checks the browser would have made on a native submit — `required`
 * and number bounds — re-run in code, because the titlebar Save calls
 * `save()` directly and skips native validation, and SchemaField's controls
 * carry no `required` of their own. An empty required string used to pass
 * the server too, since only `null` fails its required check.
 */
export function validateSchemaDraft(
  fields: EntityFieldSchema[],
  draft: Record<string, EntityFieldValue>,
): string | null {
  for (const field of fields) {
    const value = draft[field.key];
    if (field.required && isBlank(value)) {
      return `${field.label} is required.`;
    }
    if (field.type === "number" && typeof value === "number") {
      if (field.min !== undefined && value < field.min) {
        return `${field.label} must be at least ${field.min}.`;
      }
      if (field.max !== undefined && value > field.max) {
        return `${field.label} must be at most ${field.max}.`;
      }
    }
  }
  return null;
}

/**
 * A `createOnly` field is answered once and locked from then on — the server
 * refuses a new value (`validateImmutableFieldValues`). One still unset stays
 * editable: that is the migration path for entities that predate the field.
 */
export function isLockedCreateOnly(
  field: EntityFieldSchema,
  stored: EntityFieldValue | undefined,
): boolean {
  return field.createOnly === true && !isBlank(stored);
}
