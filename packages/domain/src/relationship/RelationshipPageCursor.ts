import {
  KeysetPageCursor,
  type KeysetPagePosition,
} from "../shared/KeysetPageCursor";

/**
 * A position in the `relationships` list's (createdAt, id) keyset order,
 * carried by the cursor itself — see KeysetPageCursor. A bare relationship id
 * is still accepted as `after`, and still looked up through the viewer's
 * visibility.
 */
export type RelationshipPagePosition = KeysetPagePosition;

export const RelationshipPageCursor = KeysetPageCursor;
