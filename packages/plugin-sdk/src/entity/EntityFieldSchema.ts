import { ValidationError } from "@campaignos/domain";

export const ENTITY_FIELD_TYPES = [
  "string",
  "text",
  "number",
  "boolean",
  "enum",
] as const;

export type EntityFieldType = (typeof ENTITY_FIELD_TYPES)[number];

export type EntityFieldValue = string | number | boolean | null;

export interface EntityFieldSchema {
  key: string;
  label: string;
  type: EntityFieldType;
  required?: boolean;
  // Required, non-empty when type is "enum" — the allowed values. On a
  // "string" or "text" field, optional open suggestions instead (the host
  // renders a datalist; any value is still accepted). Not allowed on
  // "number" or "boolean".
  options?: string[];
  // Only meaningful when type is "number".
  min?: number;
  max?: number;
  // Only meaningful when type is "string" or "text".
  maxLength?: number;
  // Answered once, when the entity is created, and locked from then on — for
  // a field that classifies what an entity *is* rather than recording what it
  // currently looks like, where a later flip would silently reinterpret every
  // other value on the sheet (Lanternfall's Common-NPC-vs-Monster split is the first
  // one). Two things follow from it, both in core rather than in any plugin:
  // the host's create form offers the field up front (apps/web's
  // EntityFormWindow), and an update that changes an already-set value is
  // rejected (validateImmutableFieldValues, called from apps/api's
  // EntityService). Leaving it unset at creation is allowed, and is what
  // every entity predating the field has — the first write is then the one
  // that locks it, which is what gives an existing sheet a migration path.
  createOnly?: boolean;
  // Once settled, settled for anyone but a campaign writer — for a one-way
  // progress marker a player must not be able to wind back on their own
  // sheet ("this step has been done"), where createOnly would be too strong
  // because a Storyteller still needs to be able to reopen the step. A value
  // counts as settled when it is `true` (a boolean) or any non-null value
  // (every other type); a boolean left `false` is not settled yet. A write
  // made on a non-writer's behalf — the owning player's own save, or a sheet
  // change request they submit — may not move a settled value to anything
  // else, `null` included (validateStickyFieldValues, called from apps/api's
  // EntityService on those paths). A campaign writer's write is not checked,
  // so the Storyteller can reset it. Purely a server rule: nothing on the
  // client reads it.
  sticky?: boolean;
}

export function validateEntityFieldSchema(schema: EntityFieldSchema): void {
  if (!schema.key.trim()) {
    throw new ValidationError("Entity field key is required.");
  }

  // Sheet values live in a plain object, read as `values[field.key] ?? null`.
  // A key like 'constructor' or 'toString' would read the inherited function
  // rather than "missing" whenever the sheet has no value for it.
  if (schema.key in Object.prototype) {
    throw new ValidationError(
      `Entity field key '${schema.key}' is reserved; choose another key.`,
    );
  }

  if (!schema.label.trim()) {
    throw new ValidationError(
      `Entity field '${schema.key}' is missing a label.`,
    );
  }

  // A type outside the union (a plugin built from data, or cast with `as`)
  // falls through validateEntityFieldValue's switch, so the field would
  // accept any value at all.
  if (!(ENTITY_FIELD_TYPES as readonly string[]).includes(schema.type)) {
    throw new ValidationError(
      `Entity field '${schema.key}' has unknown type '${String(schema.type)}'.`,
    );
  }

  // NaN fails every comparison, so a NaN bound would silently disable the
  // check rather than reject anything.
  for (const [name, bound] of [
    ["min", schema.min],
    ["max", schema.max],
  ] as const) {
    if (bound !== undefined && !Number.isFinite(bound)) {
      throw new ValidationError(
        `Entity field '${schema.key}' has a non-finite ${name}.`,
      );
    }
  }

  // A bound on the wrong kind of field is never checked by
  // validateEntityFieldValue, so it reads as a constraint and enforces none.
  if (
    schema.type !== "number" &&
    (schema.min !== undefined || schema.max !== undefined)
  ) {
    throw new ValidationError(
      `Entity field '${schema.key}' declares min/max, which only apply to 'number' fields.`,
    );
  }

  if (
    schema.maxLength !== undefined &&
    schema.type !== "string" &&
    schema.type !== "text"
  ) {
    throw new ValidationError(
      `Entity field '${schema.key}' declares maxLength, which only applies to 'string' and 'text' fields.`,
    );
  }

  if (
    schema.maxLength !== undefined &&
    (!Number.isInteger(schema.maxLength) || schema.maxLength < 0)
  ) {
    throw new ValidationError(
      `Entity field '${schema.key}' maxLength must be a non-negative integer.`,
    );
  }

  if (
    schema.min !== undefined &&
    schema.max !== undefined &&
    schema.min > schema.max
  ) {
    throw new ValidationError(
      `Entity field '${schema.key}' has min ${schema.min} above max ${schema.max}, so no value could pass.`,
    );
  }

  if (
    schema.type === "enum" &&
    (!schema.options || schema.options.length === 0)
  ) {
    throw new ValidationError(
      `Entity field '${schema.key}' is type 'enum' but declares no options.`,
    );
  }

  // Options mean something on an enum (the closed set) and on a string or
  // text field (open suggestions). On a number or
  // boolean nothing reads them, so they can only be a mistake.
  if (
    (schema.type === "number" || schema.type === "boolean") &&
    schema.options !== undefined
  ) {
    throw new ValidationError(
      `Entity field '${schema.key}' declares options, which a ${schema.type} field cannot use.`,
    );
  }

  if (schema.options !== undefined) {
    const seen = new Set<string>();
    for (const option of schema.options) {
      if (typeof option !== "string") {
        throw new ValidationError(
          `Entity field '${schema.key}' has a non-string option.`,
        );
      }
      if (seen.has(option)) {
        throw new ValidationError(
          `Entity field '${schema.key}' lists option '${option}' more than once.`,
        );
      }
      seen.add(option);
    }
  }
}

export function validateEntityFieldValue(
  schema: EntityFieldSchema,
  value: EntityFieldValue,
): void {
  if (value === null) {
    if (schema.required) {
      throw new ValidationError(`Field '${schema.key}' is required.`);
    }
    return;
  }

  switch (schema.type) {
    case "string":
    case "text":
      if (typeof value !== "string") {
        throw new ValidationError(`Field '${schema.key}' must be a string.`);
      }
      if (schema.maxLength !== undefined && value.length > schema.maxLength) {
        throw new ValidationError(
          `Field '${schema.key}' exceeds ${schema.maxLength} characters.`,
        );
      }
      break;
    case "number":
      // Finite, not just not-NaN: JSON.parse turns 1e400 into Infinity, which
      // passed a field with no max and was then stored as null — the Json
      // column cannot hold it — silently clearing what validation approved.
      if (typeof value !== "number" || !Number.isFinite(value)) {
        throw new ValidationError(`Field '${schema.key}' must be a number.`);
      }
      if (schema.min !== undefined && value < schema.min) {
        throw new ValidationError(
          `Field '${schema.key}' must be >= ${schema.min}.`,
        );
      }
      if (schema.max !== undefined && value > schema.max) {
        throw new ValidationError(
          `Field '${schema.key}' must be <= ${schema.max}.`,
        );
      }
      break;
    case "boolean":
      if (typeof value !== "boolean") {
        throw new ValidationError(`Field '${schema.key}' must be a boolean.`);
      }
      break;
    case "enum":
      if (
        typeof value !== "string" ||
        !(schema.options ?? []).includes(value)
      ) {
        throw new ValidationError(
          `Field '${schema.key}' must be one of: ${(schema.options ?? []).join(", ")}.`,
        );
      }
      break;
  }
}
