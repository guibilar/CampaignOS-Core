import { ValidationError } from "../shared";
import {
  KEYSET_CURSOR_MAX_ENCODED_LENGTH,
  compareKeysetPositions,
  encodeKeysetPosition,
  parseKeysetPosition,
} from "../shared/KeysetPageCursor";

/**
 * A position in the newest-first chat history: the `createdAt` of a message
 * plus its id.
 *
 * The id half is the whole point, and it is what makes this different from
 * every other cursor in the codebase. The dice-roll feed — the closest
 * existing analogue — pages with a bare `createdAt` (`{ lt: before }`,
 * `orderBy createdAt desc`), which silently drops rows whenever two share a
 * timestamp: the ones at the cursor's exact instant sit on the wrong side of a
 * strict `<` and are never returned by any page. Dice rolls need a click each,
 * so two landing in the same millisecond is a curiosity. Chat messages arrive
 * in bursts from several people at once, and `now()` has millisecond
 * resolution in Postgres — ties are ordinary, and a dropped message is the one
 * failure a chat cannot have.
 *
 * So ordering is `(createdAt DESC, id DESC)` and the cursor carries both, with
 * the repository comparing them as a tuple. Ids are random uuids, so the id
 * half is an arbitrary but *stable* tiebreak — which is all a cursor needs.
 *
 * Serialized as `<iso>|<id>` for the wire. Deliberately not encoded any
 * further: `packages/domain` is imported by `apps/web` as well as the API, so
 * this cannot reach for `Buffer`, and a readable cursor is easier to debug
 * than a base64 blob. Clients must still treat it as opaque — pass back
 * whatever `ChatMessage.cursor` gave you, don't construct one.
 */
export interface ChatMessageCursor {
  createdAt: Date;
  id: string;
}

// toISOString is fixed-width only for years 0000–9999; outside that it writes
// "+010000-…" / "-000001-…", which breaks the byte-order comparison the read
// cursor's forward-only upsert relies on — and a far-future cursor would
// silence a member's badge for good. No real message falls outside it.
const MIN_YEAR = 0;
const MAX_YEAR = 9999;

export function encodeChatMessageCursor(cursor: ChatMessageCursor): string {
  return encodeKeysetPosition(cursor);
}

/**
 * Parses a cursor produced by `encodeChatMessageCursor`. Throws rather than
 * returning null on anything malformed: a cursor is client-supplied, and
 * quietly treating a broken one as "start from the top" would make a paging
 * bug look like a chat that keeps replaying its most recent page.
 *
 * The timestamp half is read leniently (anything `new Date()` parses), as it
 * always has been — see `parseKeysetPosition` for the shared rules.
 */
export function decodeChatMessageCursor(value: string): ChatMessageCursor {
  const parsed = parseKeysetPosition(value, {
    timestamp: "lenient",
    maxLength: KEYSET_CURSOR_MAX_ENCODED_LENGTH,
    minYear: MIN_YEAR,
    maxYear: MAX_YEAR,
  });

  if (parsed.kind !== "position") {
    throw new ValidationError("Malformed chat cursor.");
  }

  return parsed.position;
}

/**
 * Orders two cursors the way the feed does: `createdAt` first, message id
 * only breaking a tie. Negative when `a` is older, positive when newer, zero
 * when they are the same position.
 *
 * Exists for the read cursor, which must only ever move forwards. A client
 * with two tabs open, or one slow request landing after a fast one, will
 * happily send an older position after a newer one; taking the max here is
 * what keeps an unread badge from walking backwards and re-announcing
 * messages the user has already read.
 */
export function compareChatMessageCursors(
  a: ChatMessageCursor,
  b: ChatMessageCursor,
): number {
  return compareKeysetPositions(a, b);
}
