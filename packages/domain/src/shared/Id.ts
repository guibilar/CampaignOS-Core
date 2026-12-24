import { ValidationError } from "./errors/ValidationError";

/**
 * Far past any id this system mints (UUIDs, plus a few composite ids under a
 * hundred characters). Every id is a client-supplied string on the way in, and
 * nothing else bounded it before it reached a query.
 */
const MAX_ID_LENGTH = 512;

export class Id<Brand extends string> {
  private readonly _brand!: Brand;

  private constructor(private readonly value: string) {}

  static create<B extends string>(): Id<B> {
    return new Id<B>(crypto.randomUUID());
  }

  static fromString<B extends string>(value: string): Id<B> {
    if (!value.trim()) {
      // A domain error, not a generic one: this is the validation path every
      // client-supplied id passes through, and graphql/errors.ts re-throws
      // anything it doesn't recognise — so a raw Error here surfaced a
      // malformed id as INTERNAL_SERVER_ERROR instead of BAD_USER_INPUT.
      throw new ValidationError("Id cannot be empty.");
    }

    // Postgres refuses NUL in a text parameter, which surfaced as a masked
    // 500 rather than as bad input.
    if (value.length > MAX_ID_LENGTH || value.includes("\u0000")) {
      throw new ValidationError("Id is not valid.");
    }

    return new Id<B>(value);
  }

  toString(): string {
    return this.value;
  }

  equals(other: Id<Brand>): boolean {
    return this.value === other.value;
  }
}
