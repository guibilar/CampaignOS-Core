import {
  Attachment,
  AttachmentId,
  AttachmentRepository,
  NotFoundError,
  isUploadOwnedBy,
} from "@campaignos/domain";

export interface CreateAttachmentDto {
  noteId: string;
  url: string;
  fileName: string;
  mimeType: string;
  sizeBytes: number;
}

export interface AttachmentFileStore {
  delete(url: string): Promise<void>;
}

export class AttachmentService {
  constructor(
    private readonly repository: AttachmentRepository,
    private readonly fileStore: AttachmentFileStore,
  ) {}

  async createAttachment(dto: CreateAttachmentDto): Promise<Attachment> {
    const attachment = Attachment.create(dto);

    await this.repository.create(attachment);

    return attachment;
  }

  async getAttachment(id: string): Promise<Attachment> {
    const attachment = await this.repository.findById(
      AttachmentId.fromString(id),
    );

    if (!attachment) {
      throw new NotFoundError("Attachment not found.");
    }

    return attachment;
  }

  async listByNote(noteId: string): Promise<Attachment[]> {
    return this.repository.findByNote(noteId);
  }

  /**
   * Retires every attachment of notes that were just deleted. Notes are only
   * soft-deleted, so their attachment rows used to live on — and the files
   * stayed on disk and servable to anyone holding the URL. Best-effort per
   * file: one that is already gone, or a row a concurrent delete beat us to,
   * must not stop the rest.
   */
  async deleteForNotes(noteIds: readonly string[]): Promise<void> {
    for (const noteId of noteIds) {
      // findByNote is capped per call, so drain until nothing is left; a
      // round that removes nothing would loop forever, so stop on that too.
      for (;;) {
        const attachments = await this.repository.findByNote(noteId);
        if (attachments.length === 0) {
          break;
        }
        let removed = 0;
        for (const attachment of attachments) {
          try {
            await this.repository.delete(attachment.Id);
            removed += 1;
          } catch (error) {
            if (!(error instanceof NotFoundError)) {
              throw error;
            }
          }
          try {
            await this.deleteOwnFile(attachment);
          } catch {
            // The row is gone, which is what stops the file being listed;
            // a file that can't be unlinked now is only disk, not access.
          }
        }
        if (removed === 0) {
          break;
        }
      }
    }
  }

  async deleteAttachment(id: string): Promise<void> {
    const attachment = await this.getAttachment(id);

    await this.repository.delete(attachment.Id);

    // The row is gone, so the delete has happened: a file that can't be
    // unlinked is logged, not reported as a failed delete.
    try {
      await this.deleteOwnFile(attachment);
    } catch (error) {
      console.error(
        `Failed to delete attachment file ${attachment.Url}`,
        error,
      );
    }
  }

  /**
   * Only a file under the attachment's own note directory is deleted. Every
   * attachment url is written by the upload, but deleting whatever the row
   * named would make any row that ever held another record's path a delete
   * of that record's file.
   */
  private async deleteOwnFile(attachment: Attachment): Promise<void> {
    if (isUploadOwnedBy(attachment.Url, attachment.NoteId)) {
      await this.fileStore.delete(attachment.Url);
    }
  }
}
