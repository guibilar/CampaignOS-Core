import { Prisma } from "../../generated/prisma/client";

/**
 * The columns a P2002 unique-constraint error names, or null for any other
 * error. Under Prisma 7 with the pg driver adapter the error carries no
 * `meta.target`; the columns are in `meta.driverAdapterError.cause.constraint`
 * (parsed by the adapter from Postgres' "Key (...)" detail), as `fields` or
 * `index`. Both shapes are read so the check works on either engine.
 */
export function uniqueConstraintFields(error: unknown): string[] | null {
  if (
    !(error instanceof Prisma.PrismaClientKnownRequestError) ||
    error.code !== "P2002"
  ) {
    return null;
  }
  const meta = (error.meta ?? {}) as Record<string, unknown>;
  const fields: string[] = [];
  const add = (value: unknown) => {
    if (typeof value === "string") fields.push(value);
    else if (Array.isArray(value))
      value.forEach((v) => typeof v === "string" && fields.push(v));
  };
  add(meta.target);
  const adapterError = meta.driverAdapterError as
    { cause?: { constraint?: Record<string, unknown> } } | undefined;
  const constraint = adapterError?.cause?.constraint;
  if (constraint) {
    add(constraint.fields);
    add(constraint.index);
  }
  // The adapter keeps Postgres' quoting ("campaignId"); compare bare names.
  return fields.map((field) => field.replace(/^"|"$/g, ""));
}

/** Whether a P2002 error names `column` among its constrained columns. */
export function isUniqueViolationOn(error: unknown, column: string): boolean {
  const fields = uniqueConstraintFields(error);
  return (
    fields !== null &&
    fields.some((field) => field === column || field.includes(column))
  );
}
