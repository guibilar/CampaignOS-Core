import { EntityCategory, ValidationError } from "@campaignos/domain";
import {
  EntityFieldSchema,
  EntityFieldValue,
  validateEntityFieldSchema,
  validateEntityFieldValue,
} from "./EntityFieldSchema";

// Declares the field schema a plugin attaches to entities of a given
// `Entity.type` (e.g. Lanternfall's "Lantern Wayfarer").
// Core `Entity` stays untyped — see the README for why this isn't typed
// fields directly on `Entity`.
export interface EntityExtension {
  entityType: string;
  category: EntityCategory;
  fields: EntityFieldSchema[];
}

export function validateEntityExtension(extension: EntityExtension): void {
  if (!extension.entityType.trim()) {
    throw new ValidationError("Entity extension's entityType is required.");
  }

  // Entities store their type trimmed, so an untrimmed extension type would
  // never match one — the sheet would silently never appear.
  if (extension.entityType !== extension.entityType.trim()) {
    throw new ValidationError(
      `Entity extension type '${extension.entityType}' has leading or trailing whitespace.`,
    );
  }

  // A typo here fails every create with a category error far from its cause.
  if (
    !(Object.values(EntityCategory) as string[]).includes(extension.category)
  ) {
    throw new ValidationError(
      `Entity extension for '${extension.entityType}' has unknown category '${String(extension.category)}'.`,
    );
  }

  const seen = new Set<string>();
  for (const field of extension.fields) {
    validateEntityFieldSchema(field);
    if (seen.has(field.key)) {
      throw new ValidationError(
        `Entity extension for '${extension.entityType}' declares field '${field.key}' more than once.`,
      );
    }
    seen.add(field.key);
  }
}

export function validateEntityFieldValues(
  extension: EntityExtension,
  values: Record<string, EntityFieldValue>,
): void {
  for (const field of extension.fields) {
    validateEntityFieldValue(field, values[field.key] ?? null);
  }
}

/**
 * Guards the `createOnly` fields (see EntityFieldSchema) of an entity that
 * already exists: an answer that has been given cannot be changed, an answer
 * that has not can still be given once.
 *
 * Re-sending the same value is deliberately fine, because a host sheet
 * normally posts its whole field map on every save — treating that as an
 * attempted change would make the entity unsavable rather than protecting
 * anything.
 */
export function validateImmutableFieldValues(
  extension: EntityExtension,
  previous: Record<string, EntityFieldValue>,
  next: Record<string, EntityFieldValue>,
): void {
  for (const field of extension.fields) {
    if (!field.createOnly) {
      continue;
    }

    const before = previous[field.key] ?? null;

    if (before === null) {
      continue;
    }

    if ((next[field.key] ?? null) !== before) {
      throw new ValidationError(
        `Field '${field.key}' is set when the entity is created and cannot be changed afterwards.`,
      );
    }
  }
}

/** Whether a stored value counts as settled for a `sticky` field. */
export function isSettledStickyValue(value: EntityFieldValue): boolean {
  return value !== null && value !== false;
}

/**
 * Guards the `sticky` fields (see EntityFieldSchema) against a write made on
 * a non-writer's behalf: a settled value (`true`, or any non-null value for a
 * non-boolean) must arrive unchanged. An unsettled one may be set freely.
 *
 * The host calls this only on the non-writer paths — a campaign writer may
 * reset a sticky field, which is the point of it being sticky rather than
 * createOnly. Re-sending the same value is fine for the same reason it is in
 * validateImmutableFieldValues: sheets post their whole field map.
 */
export function validateStickyFieldValues(
  extension: EntityExtension,
  previous: Record<string, EntityFieldValue>,
  next: Record<string, EntityFieldValue>,
): void {
  for (const field of extension.fields) {
    if (!field.sticky) {
      continue;
    }

    const before = previous[field.key] ?? null;

    if (!isSettledStickyValue(before)) {
      continue;
    }

    if ((next[field.key] ?? null) !== before) {
      throw new ValidationError(
        `Field '${field.key}' has been set and only a storyteller can change it now.`,
      );
    }
  }
}
