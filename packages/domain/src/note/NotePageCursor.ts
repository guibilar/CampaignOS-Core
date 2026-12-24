import {
  KeysetPageCursor,
  type KeysetPagePosition,
} from "../shared/KeysetPageCursor";

/**
 * A position in the note lists' (createdAt, id) keyset order (`notes`,
 * `noteRoots`, `Note.children`), carried by the cursor itself — see
 * KeysetPageCursor. A bare note id is still accepted as `after`, and still
 * looked up through the viewer's visibility.
 */
export type NotePagePosition = KeysetPagePosition;

export const NotePageCursor = KeysetPageCursor;
