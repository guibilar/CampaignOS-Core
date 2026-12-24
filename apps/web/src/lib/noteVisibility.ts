import type { NoteVisibility } from "../gql/graphql";

/**
 * The visibility a new note starts at, given what it is being written
 * about. Only a default — the author can still pick any level they may
 * author.
 *
 * A note seeded from an entity carries that entity's name and id in its
 * body (`[[Name|entity:<id>]]`), so a SHARED default on a hidden entity
 * would hand every Player the hidden NPC's name the moment the note was
 * saved as offered. A sub-note follows its parent: a child filed under a
 * PRIVATE or TARGETED note is written for that narrower audience, and a
 * SHARED child there would surface to players as a root. TARGETED folds
 * to PRIVATE because the parent's recipient list is not carried over.
 *
 * Non-writers (players) always start PRIVATE: a player's note is a journal
 * entry unless they choose otherwise.
 */
export function defaultNoteVisibility(options: {
  isWriter: boolean;
  /** Visibility of the entity the note is seeded from, if any. */
  entityVisibility?: string | null;
  /** Visibility of the parent note, if the new note is a sub-note. */
  parentVisibility?: string | null;
}): NoteVisibility {
  if (!options.isWriter) {
    return "PRIVATE";
  }
  if (options.entityVisibility && options.entityVisibility !== "PUBLIC") {
    return "PRIVATE";
  }
  if (options.parentVisibility && options.parentVisibility !== "SHARED") {
    return "PRIVATE";
  }
  return "SHARED";
}
