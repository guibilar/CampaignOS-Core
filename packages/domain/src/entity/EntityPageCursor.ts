import {
  KeysetPageCursor,
  type KeysetPagePosition,
} from "../shared/KeysetPageCursor";

/**
 * A position in the entity list's (createdAt, id) keyset order, carried by the
 * cursor itself — see KeysetPageCursor for why a cursor names its own
 * position rather than a row.
 */
export type EntityPagePosition = KeysetPagePosition;

export const EntityPageCursor = KeysetPageCursor;
