import type { CampaignRole } from "../campaignMember";
import type { Note } from "../note";
import { NoteVisibility } from "../note";
import type { UserId } from "../user";
import { isStorytellerTier } from "./StorytellerTier";

export function canViewNote(
  note: Note,
  userId: UserId,
  role: CampaignRole,
): boolean {
  return canViewNoteRecord(
    {
      authorId: note.AuthorId.toString(),
      visibility: note.Visibility,
      recipientIds: note.RecipientIds.map((recipient) => recipient.toString()),
    },
    userId.toString(),
    role,
  );
}

/**
 * The fields `canViewNote` decides on, for a caller that has a note's row
 * rather than its aggregate — the uploads route, which gates an attachment on
 * its note without rehydrating the note.
 */
export interface NoteAccessRecord {
  authorId: string;
  visibility: NoteVisibility;
  recipientIds: readonly string[];
}

export function canViewNoteRecord(
  note: NoteAccessRecord,
  userId: string,
  role: CampaignRole,
): boolean {
  if (note.authorId === userId) {
    return true;
  }

  switch (note.visibility) {
    case NoteVisibility.SHARED:
      return true;
    case NoteVisibility.PRIVATE:
      return isStorytellerTier(role);
    case NoteVisibility.TARGETED:
      // A handout with no recipients left reads as PRIVATE, the same way
      // Note.rehydrate reads that row.
      return note.recipientIds.length === 0
        ? isStorytellerTier(role)
        : note.recipientIds.includes(userId);
  }
}

export function filterNotesByVisibility(
  notes: Note[],
  userId: UserId,
  role: CampaignRole,
): Note[] {
  return notes.filter((note) => canViewNote(note, userId, role));
}

/**
 * Storyteller-tier roles may edit any note they can view; players only the
 * notes they authored. Observers can never edit (they also cannot create,
 * so the author check can never be true for them).
 */
export function canEditNote(
  note: Note,
  userId: UserId,
  role: CampaignRole,
): boolean {
  if (!canViewNote(note, userId, role)) {
    return false;
  }

  if (isStorytellerTier(role)) {
    return true;
  }

  return role === "PLAYER" && note.AuthorId.equals(userId);
}

/**
 * Players may author SHARED and PRIVATE notes (a PRIVATE player note is a
 * journal the Storyteller side can still read); TARGETED handouts remain a
 * Storyteller-tier tool.
 */
export function canAuthorNoteVisibility(
  role: CampaignRole,
  visibility: NoteVisibility,
): boolean {
  if (isStorytellerTier(role)) {
    return true;
  }

  return role === "PLAYER" && visibility !== NoteVisibility.TARGETED;
}
