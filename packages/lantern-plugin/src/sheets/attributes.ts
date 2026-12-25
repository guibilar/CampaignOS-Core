import type {
  EntityFieldSchema,
  EntityFieldValue,
} from "@campaignos/plugin-sdk";

export const ATTRIBUTES = [
  { key: "might", label: "Might" },
  { key: "wits", label: "Wits" },
  { key: "nerve", label: "Nerve" },
  { key: "lore", label: "Lore" },
] as const;

export type AttributeKey = (typeof ATTRIBUTES)[number]["key"];

export function isAttributeKey(value: unknown): value is AttributeKey {
  return ATTRIBUTES.some((attribute) => attribute.key === value);
}

export function attributeLabel(key: AttributeKey): string {
  return ATTRIBUTES.find((attribute) => attribute.key === key)!.label;
}

export function attributeFields(max: number): EntityFieldSchema[] {
  return ATTRIBUTES.map(({ key, label }) => ({
    key,
    label,
    type: "number",
    min: 0,
    max,
  }));
}

/** A sheet value as a number. An empty field counts as 0. */
export function numberOf(value: EntityFieldValue | undefined): number {
  return typeof value === "number" && Number.isFinite(value) ? value : 0;
}

/** A sheet value as a whole number: a check has no use for half a point. */
export function ratingOf(value: EntityFieldValue | undefined): number {
  return Math.floor(numberOf(value));
}

/** Vigor now. A sheet that never recorded a loss is at its maximum. */
export function vigorOf(values: Record<string, EntityFieldValue>): number {
  return typeof values.vigorCurrent === "number"
    ? values.vigorCurrent
    : numberOf(values.vigorMax);
}

/**
 * A loss stops at 0 and a recovery stops at the maximum. A sheet with no
 * maximum has no ceiling, and vigor already above the maximum is never cut.
 */
export function limitVigor(
  next: number,
  now: number,
  max: EntityFieldValue | undefined,
): number {
  const limit = numberOf(max);
  const ceiling = limit > 0 ? Math.max(limit, now) : Infinity;
  return Math.max(0, Math.min(next, ceiling));
}

export function changeVigor(
  values: Record<string, EntityFieldValue>,
  change: number,
): Record<string, EntityFieldValue> {
  const now = vigorOf(values);
  return {
    ...values,
    vigorCurrent: limitVigor(now + change, now, values.vigorMax),
  };
}
