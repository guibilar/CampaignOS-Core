import { ValidationError } from "./errors";

/**
 * A position in a list's (createdAt, id) keyset order, carried by the cursor
 * itself.
 *
 * A bare-id cursor has to be looked up to learn where it sits, and that lookup
 * is both a query per page and a hazard: through the viewer's visibility it
 * fails a Player's paging ("Invalid pagination cursor") the moment the
 * Storyteller hides the last row of their page, and without it it reports
 * whether a hidden id exists. A cursor that names its own position needs no
 * row at all — any `<iso>|<id>` pair is a valid place to start, whether or not
 * a row is there, so it can't be used to ask about one.
 *
 * Encoded `<createdAt ISO>|<id>`, the same shape `ChatMessageCursor` uses.
 * Shared by every keyset-paged list ordered that way — `EntityPageCursor`,
 * `NotePageCursor`, `RelationshipPageCursor` — so one rule decodes them all.
 */
export interface KeysetPagePosition {
  createdAt: Date;
  id: string;
}

export const KEYSET_CURSOR_SEPARATOR = "|";

/** The id half of every `<iso>|<id>` cursor: a uuid fits, a separator cannot. */
export const KEYSET_CURSOR_ID_PATTERN = /^[A-Za-z0-9_-]{1,64}$/;

/**
 * The length cap the chat and dice-roll cursors apply before parsing. An
 * encoded cursor is a 24-character ISO timestamp, the separator and a uuid
 * (36): ~61 characters. The bound leaves room for that and nothing more —
 * `markChatRead` stores what it's given, so an unbounded decode let a member
 * park megabytes in their read-cursor row and have every unread count send it
 * back to the database as a query parameter.
 */
export const KEYSET_CURSOR_MAX_ENCODED_LENGTH = 80;

const STRICT_ISO_PATTERN =
  /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?Z$/;

/**
 * What a caller accepts as a cursor. The three codecs built on this decoder
 * predate it and clients hold the strings they emitted, so each keeps exactly
 * the set it accepted before — these are the axes they differ on.
 */
export interface KeysetCursorRules {
  /**
   * "iso": only the fixed `YYYY-MM-DDTHH:MM:SS(.sss)Z` shape `toISOString`
   * writes. "lenient": anything `new Date()` parses.
   */
  timestamp: "iso" | "lenient";
  /** Values longer than this are refused before any parsing. */
  maxLength?: number;
  /** Inclusive UTC-year bounds on the decoded instant. */
  minYear?: number;
  maxYear?: number;
}

/**
 * - `position`: a cursor, decoded.
 * - `not-a-cursor`: the value does not have the shape the rules ask for.
 * - `invalid`: it has the shape, but names no acceptable instant.
 */
export type KeysetCursorParse =
  | { kind: "position"; position: KeysetPagePosition }
  | { kind: "not-a-cursor" }
  | { kind: "invalid" };

const NOT_A_CURSOR: KeysetCursorParse = { kind: "not-a-cursor" };
const INVALID: KeysetCursorParse = { kind: "invalid" };

export function encodeKeysetPosition(position: KeysetPagePosition): string {
  return `${position.createdAt.toISOString()}${KEYSET_CURSOR_SEPARATOR}${position.id}`;
}

/**
 * The one decoder for an `<iso>|<id>` position. Never throws: each codec maps
 * the outcome onto its own null/throw contract and error message.
 */
export function parseKeysetPosition(
  value: string,
  rules: KeysetCursorRules,
): KeysetCursorParse {
  if (rules.maxLength !== undefined && value.length > rules.maxLength) {
    return NOT_A_CURSOR;
  }

  // Neither half can contain the separator, so the first occurrence is the
  // only place a valid cursor can split.
  const separatorIndex = value.indexOf(KEYSET_CURSOR_SEPARATOR);
  if (separatorIndex === -1) {
    return NOT_A_CURSOR;
  }

  const timestamp = value.slice(0, separatorIndex);
  const id = value.slice(separatorIndex + 1);

  if (
    !KEYSET_CURSOR_ID_PATTERN.test(id) ||
    (rules.timestamp === "iso" && !STRICT_ISO_PATTERN.test(timestamp))
  ) {
    return NOT_A_CURSOR;
  }

  const createdAt = new Date(timestamp);
  if (Number.isNaN(createdAt.getTime())) {
    return INVALID;
  }

  const year = createdAt.getUTCFullYear();
  if (
    (rules.minYear !== undefined && year < rules.minYear) ||
    (rules.maxYear !== undefined && year > rules.maxYear)
  ) {
    return INVALID;
  }

  return { kind: "position", position: { createdAt, id } };
}

/**
 * Orders two positions the way a `(createdAt, id)` keyset does: `createdAt`
 * first, the id only breaking a tie. Negative when `a` is older, positive
 * when newer, zero when they are the same position.
 */
export function compareKeysetPositions(
  a: KeysetPagePosition,
  b: KeysetPagePosition,
): number {
  const byTime = a.createdAt.getTime() - b.createdAt.getTime();

  if (byTime !== 0) {
    return byTime;
  }

  return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
}

export const KeysetPageCursor = {
  encode(position: KeysetPagePosition): string {
    return encodeKeysetPosition(position);
  },

  /**
   * The position a cursor names, or null for a value that is not one (a bare
   * row id from a client that predates the cursor).
   */
  tryDecode(value: string): KeysetPagePosition | null {
    const parsed = parseKeysetPosition(value, { timestamp: "iso" });

    switch (parsed.kind) {
      case "position":
        return parsed.position;
      case "not-a-cursor":
        return null;
      case "invalid":
        throw new ValidationError("Invalid pagination cursor");
    }
  },
};
