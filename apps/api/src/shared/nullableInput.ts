import { ValidationError } from "@campaignos/domain";

/**
 * Refuses an explicit `null` for update fields that have no cleared state.
 *
 * GraphQL has no way to say "optional but never null", so every optional
 * field of an update input also accepts null. Omitted means "unchanged"; a
 * null for one of these used to reach `.trim()` as a TypeError, or an enum
 * column as a value that reads back as something else.
 */
export function assertNoNullFields<T extends object>(
  dto: T,
  fields: readonly (keyof T & string)[],
): void {
  const nulled = fields.filter((field) => dto[field] === null);

  if (nulled.length > 0) {
    throw new ValidationError(
      `${nulled.join(", ")} cannot be null — omit a field to leave it unchanged.`,
    );
  }
}
