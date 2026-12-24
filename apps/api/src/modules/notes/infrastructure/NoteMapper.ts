import { Note, NoteId, NoteVisibility, UserId } from "@campaignos/domain";
import { PersistedSnapshots } from "@campaignos/database";
import type {
  Note as PrismaNote,
  NoteRecipient as PrismaNoteRecipient,
} from "@campaignos/database";

export type NoteRecord = PrismaNote & { recipients: PrismaNoteRecipient[] };

export class NoteMapper {
  /** See PersistedSnapshots: lets an update write only what it changed. */
  static readonly snapshots = new PersistedSnapshots<Note>();

  static toDomain(record: NoteRecord): Note {
    const note = Note.rehydrate({
      id: NoteId.fromString(record.id),
      campaignId: record.campaignId,
      authorId: UserId.fromString(record.authorId),
      title: record.title,
      content: record.content,
      parentNoteId: record.parentNoteId
        ? NoteId.fromString(record.parentNoteId)
        : null,
      visibility: record.visibility as NoteVisibility,
      recipientIds: record.recipients.map((recipient) =>
        UserId.fromString(recipient.userId),
      ),
      createdAt: record.createdAt,
      updatedAt: record.updatedAt,
      deletedAt: record.deletedAt,
    });
    return NoteMapper.snapshots.remember(
      note,
      NoteMapper.toUpdatableColumns(note),
    );
  }

  /**
   * A note's visibility and its recipient list are one rule — recipients
   * exactly when TARGETED — so they are written together whenever either
   * changes (see PersistedSnapshots.changed).
   */
  static readonly writeGroups = [["visibility", "recipients"]] as const;

  /**
   * What a content update may write, plus the recipient list under a virtual
   * key. Not parentNoteId (moves have their own locked write) and not
   * deletedAt (only the delete path sets it).
   */
  static toUpdatableColumns(note: Note) {
    return {
      title: note.Title,
      content: note.Content,
      visibility: note.Visibility,
      recipients: note.RecipientIds.map((id) => id.toString()).sort(),
    };
  }

  static toPersistence(note: Note) {
    return {
      id: note.Id.toString(),
      campaignId: note.CampaignId,
      authorId: note.AuthorId.toString(),
      title: note.Title,
      content: note.Content,
      parentNoteId: note.ParentNoteId?.toString() ?? null,
      visibility: note.Visibility,
      createdAt: note.CreatedAt,
      updatedAt: note.UpdatedAt,
      deletedAt: note.DeletedAt,
    };
  }

  static toRecipientCreates(note: Note) {
    return note.RecipientIds.map((userId) => ({ userId: userId.toString() }));
  }
}
