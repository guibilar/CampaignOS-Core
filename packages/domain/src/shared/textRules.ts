import { normalizeDisplayText } from "./displayName";
import { ValidationError } from "./errors";

/**
 * The text rules several aggregates share, in one place. Each aggregate keeps
 * its own private validator and passes its own noun ("Campaign name", "Event
 * title"), so the message a caller sees is still the aggregate's.
 *
 * Deliberately not here: rules that only look alike. `Counter` and
 * `AudioTrack` check a name's raw length without normalizing it first, and
 * those copies stay where they are rather than gain a behaviour they never had.
 */
export const MAX_DISPLAY_NAME_LENGTH = 255;
export const MAX_DESCRIPTION_LENGTH = 1000;
export const MAX_TYPE_LABEL_LENGTH = 100;

/**
 * A human-chosen name or title: must have something left after
 * `normalizeDisplayText`, and that remainder must fit in `max`. Returns the
 * normalized value.
 */
export function assertDisplayName(
  value: string,
  noun: string,
  max: number = MAX_DISPLAY_NAME_LENGTH,
): string {
  const normalized = normalizeDisplayText(value);

  if (!normalized) {
    throw new ValidationError(`${noun} cannot be empty.`);
  }

  if (normalized.length > max) {
    throw new ValidationError(`${noun} cannot exceed ${max} characters.`);
  }

  return normalized;
}

/**
 * Optional free text: `null` passes, anything else is measured as given (no
 * trimming, no normalizing) against `max`.
 */
export function assertOptionalText(
  value: string | null,
  noun: string,
  max: number = MAX_DESCRIPTION_LENGTH,
): void {
  if (value === null) {
    return;
  }

  if (value.length > max) {
    throw new ValidationError(`${noun} cannot exceed ${max} characters.`);
  }
}

/**
 * A free-string classification label (`Entity.type`, `Relationship.type`):
 * required once trimmed, and the trimmed value must fit in `max`. Plain
 * `trim`, not `normalizeDisplayText`. Returns the trimmed value.
 */
export function assertTypeLabel(
  value: string,
  noun: string,
  max: number = MAX_TYPE_LABEL_LENGTH,
): string {
  const trimmed = value.trim();

  if (!trimmed) {
    throw new ValidationError(`${noun} is required.`);
  }

  if (trimmed.length > max) {
    throw new ValidationError(`${noun} is too long.`);
  }

  return trimmed;
}
