import { ValidationError } from "../shared";
import {
  KEYSET_CURSOR_MAX_ENCODED_LENGTH,
  KEYSET_CURSOR_SEPARATOR,
  encodeKeysetPosition,
  parseKeysetPosition,
} from "../shared/KeysetPageCursor";

/**
 * A position in the newest-first dice-roll feed: a roll's `createdAt` plus its
 * id, compared as a tuple — the same shape as `ChatMessageCursor`, and for the
 * same reason. Paging on `createdAt` alone (`{ lt: before }`) dropped every
 * roll that shared the boundary instant with the last row of a page: those sit
 * on the wrong side of a strict `<` and no page ever returned them.
 *
 * `id` is null only for a legacy cursor — a bare ISO timestamp, which is what
 * clients sent as `before` before this existed. That one keeps its old
 * strict-`<` meaning so an already-loaded client keeps paging.
 *
 * Serialized as `<iso>|<id>`. Clients must treat it as opaque and pass back
 * `DiceRollPage.nextBefore` rather than constructing one.
 */
export interface DiceRollCursor {
  createdAt: Date;
  id: string | null;
}

const MALFORMED = "Malformed dice roll cursor.";

export function encodeDiceRollCursor(cursor: {
  createdAt: Date;
  id: string;
}): string {
  return encodeKeysetPosition(cursor);
}

/**
 * Parses either an encoded `<iso>|<id>` cursor or a legacy bare timestamp.
 * Throws on anything malformed: a broken cursor silently read as "start from
 * the top" would look like a log that keeps replaying its newest page.
 *
 * Both forms read the timestamp leniently (anything `new Date()` parses) and
 * neither bounds the year, as before — see `parseKeysetPosition`.
 */
export function decodeDiceRollCursor(value: string): DiceRollCursor {
  if (value.length > KEYSET_CURSOR_MAX_ENCODED_LENGTH) {
    throw new ValidationError(MALFORMED);
  }

  if (!value.includes(KEYSET_CURSOR_SEPARATOR)) {
    return { createdAt: decodeLegacyTimestamp(value), id: null };
  }

  const parsed = parseKeysetPosition(value, { timestamp: "lenient" });

  if (parsed.kind !== "position") {
    throw new ValidationError(MALFORMED);
  }

  return parsed.position;
}

function decodeLegacyTimestamp(value: string): Date {
  const createdAt = new Date(value);

  if (value.trim() === "" || Number.isNaN(createdAt.getTime())) {
    throw new ValidationError(MALFORMED);
  }

  return createdAt;
}
