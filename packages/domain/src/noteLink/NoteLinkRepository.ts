import { NoteLink } from "./NoteLink";

export interface NoteLinkRepository {
  findByNote(noteId: string): Promise<NoteLink[]>;

  /**
   * `findByNote` for many notes in one read, keyed by source note id. A note
   * with no links is absent from the map. Each list has the same order and
   * per-note cap as `findByNote`.
   */
  findByNotes(noteIds: string[]): Promise<Map<string, NoteLink[]>>;

  replaceForNote(noteId: string, links: NoteLink[]): Promise<void>;

  /** Removes every NoteLink where noteId is the source or targetNoteId is the target. */
  deleteByNote(noteId: string): Promise<void>;

  /** Removes every NoteLink that targets the given entity. */
  deleteByTargetEntity(entityId: string): Promise<void>;
}
