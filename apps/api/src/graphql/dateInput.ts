import { ValidationError } from "@campaignos/domain";

// Postgres's timestamp starts at 24 Nov 4713 BC, which is ISO year -4712
// (there is no year 0 in BC/AD counting). The first whole year it can hold is
// -4711; nobody is losing a session to the five weeks before it.
const MIN_STORABLE_YEAR = -4711;

/**
 * Parses a required date argument. `new Date(...)` alone is not enough here:
 * an unparseable string yields Invalid Date (which Prisma rejects deep in the
 * write path as a masked internal error), so reject it up front as user input.
 */
export function parseRequiredDate(value: string, field: string): Date {
  const date = new Date(value);

  if (Number.isNaN(date.getTime())) {
    throw new ValidationError(`${field} must be a valid date string.`);
  }

  // A JS Date reaches back to year -271821; Postgres's timestamp stops at
  // 4713 BC, and a date past that failed the INSERT as a masked internal
  // error. (The top of a JS Date's range is inside Postgres's.)
  if (date.getUTCFullYear() < MIN_STORABLE_YEAR) {
    throw new ValidationError(`${field} is too far in the past.`);
  }

  return date;
}

/**
 * Parses an optional (nullable in GraphQL) date argument. `undefined` means
 * "leave unchanged" and passes through; explicit `null` is rejected — the
 * underlying columns are non-nullable, and `new Date(null)` would otherwise
 * silently coerce to the 1970 epoch.
 */
export function parseOptionalDate(
  value: string | null | undefined,
  field: string,
): Date | undefined {
  if (value === undefined) {
    return undefined;
  }

  if (value === null) {
    throw new ValidationError(`${field} cannot be null.`);
  }

  return parseRequiredDate(value, field);
}
