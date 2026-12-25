import { describe, expect, it, vi } from "vitest";
import {
  Attachment,
  AttachmentRepository,
  NotFoundError,
} from "@campaignos/domain";
import { AttachmentService, AttachmentFileStore } from "./AttachmentService";

function makeRepository(): AttachmentRepository {
  return {
    create: vi.fn(),
    findById: vi.fn(),
    findByNote: vi.fn(),
    delete: vi.fn(),
  } as unknown as AttachmentRepository;
}

function makeFileStore(): AttachmentFileStore {
  return { delete: vi.fn() } as unknown as AttachmentFileStore;
}

describe("AttachmentService.deleteAttachment", () => {
  it("deletes the DB row and unlinks the underlying file", async () => {
    const repository = makeRepository();
    const fileStore = makeFileStore();
    const attachment = Attachment.create({
      noteId: "note-1",
      url: "/uploads/note-1/a.png",
      fileName: "portrait.png",
      mimeType: "image/png",
      sizeBytes: 8,
    });
    vi.mocked(repository.findById).mockResolvedValue(attachment);
    const service = new AttachmentService(repository, fileStore);

    await service.deleteAttachment(attachment.Id.toString());

    expect(repository.delete).toHaveBeenCalledWith(attachment.Id);
    expect(fileStore.delete).toHaveBeenCalledWith("/uploads/note-1/a.png");
  });

  // The row is already gone: reporting a failure would tell the reader an
  // attachment that no longer exists is still there.
  it("succeeds when the row is deleted but the file can't be unlinked", async () => {
    const repository = makeRepository();
    const fileStore = makeFileStore();
    const attachment = Attachment.create({
      noteId: "note-1",
      url: "/uploads/note-1/a.png",
      fileName: "portrait.png",
      mimeType: "image/png",
      sizeBytes: 8,
    });
    vi.mocked(repository.findById).mockResolvedValue(attachment);
    vi.mocked(fileStore.delete).mockRejectedValue(new Error("EACCES"));
    const logged = vi.spyOn(console, "error").mockImplementation(() => {});

    await expect(
      new AttachmentService(repository, fileStore).deleteAttachment(
        attachment.Id.toString(),
      ),
    ).resolves.toBeUndefined();
    expect(logged).toHaveBeenCalled();
    logged.mockRestore();
  });

  // Only a file under the attachment's own note directory is ever deleted.
  it("removes the row but leaves a file outside the note's own directory", async () => {
    const repository = makeRepository();
    const fileStore = makeFileStore();
    const attachment = Attachment.create({
      noteId: "note-1",
      url: "/uploads/entity-9/portrait.png",
      fileName: "portrait.png",
      mimeType: "image/png",
      sizeBytes: 8,
    });
    vi.mocked(repository.findById).mockResolvedValue(attachment);
    const service = new AttachmentService(repository, fileStore);

    await service.deleteAttachment(attachment.Id.toString());

    expect(repository.delete).toHaveBeenCalledWith(attachment.Id);
    expect(fileStore.delete).not.toHaveBeenCalled();
  });

  it("throws NotFoundError and never touches the file store when the attachment doesn't exist", async () => {
    const repository = makeRepository();
    const fileStore = makeFileStore();
    vi.mocked(repository.findById).mockResolvedValue(null);
    const service = new AttachmentService(repository, fileStore);

    await expect(
      service.deleteAttachment("00000000-0000-0000-0000-000000000000"),
    ).rejects.toThrow(NotFoundError);
    expect(fileStore.delete).not.toHaveBeenCalled();
  });
});

describe("AttachmentService.deleteForNotes", () => {
  function attachmentOn(noteId: string, name: string) {
    return Attachment.create({
      noteId,
      url: `/uploads/${noteId}/${name}.png`,
      fileName: `${name}.png`,
      mimeType: "image/png",
      sizeBytes: 8,
    });
  }

  it("removes every attachment row and file of the deleted notes", async () => {
    const repository = makeRepository();
    const fileStore = makeFileStore();
    const a = attachmentOn("note-1", "a");
    const b = attachmentOn("note-2", "b");
    const remaining = new Map([
      ["note-1", [a]],
      ["note-2", [b]],
    ]);
    vi.mocked(repository.findByNote).mockImplementation(async (noteId) => {
      const rows = remaining.get(noteId) ?? [];
      remaining.set(noteId, []);
      return rows;
    });
    const service = new AttachmentService(repository, fileStore);

    await service.deleteForNotes(["note-1", "note-2"]);

    expect(repository.delete).toHaveBeenCalledWith(a.Id);
    expect(repository.delete).toHaveBeenCalledWith(b.Id);
    expect(fileStore.delete).toHaveBeenCalledWith(a.Url);
    expect(fileStore.delete).toHaveBeenCalledWith(b.Url);
  });

  it("keeps going when a file can't be unlinked or a row is already gone", async () => {
    const repository = makeRepository();
    const fileStore = makeFileStore();
    const a = attachmentOn("note-1", "a");
    const b = attachmentOn("note-1", "b");
    let served = false;
    vi.mocked(repository.findByNote).mockImplementation(async () => {
      if (served) return [];
      served = true;
      return [a, b];
    });
    vi.mocked(repository.delete).mockImplementation(async (id) => {
      if (id === a.Id) throw new NotFoundError("Attachment not found.");
    });
    vi.mocked(fileStore.delete).mockRejectedValueOnce(new Error("EACCES"));
    const service = new AttachmentService(repository, fileStore);

    await service.deleteForNotes(["note-1"]);

    expect(fileStore.delete).toHaveBeenCalledWith(b.Url);
  });

  it("stops rather than spinning when a round removes nothing", async () => {
    const repository = makeRepository();
    const fileStore = makeFileStore();
    const a = attachmentOn("note-1", "a");
    vi.mocked(repository.findByNote).mockResolvedValue([a]);
    vi.mocked(repository.delete).mockRejectedValue(
      new NotFoundError("Attachment not found."),
    );
    const service = new AttachmentService(repository, fileStore);

    await service.deleteForNotes(["note-1"]);

    expect(repository.findByNote).toHaveBeenCalledTimes(1);
  });
});
