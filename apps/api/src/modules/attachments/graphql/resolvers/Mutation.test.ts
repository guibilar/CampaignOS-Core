import { describe, expect, it, vi } from "vitest";
import { Attachment, CampaignMember, Note, User } from "@campaignos/domain";
import { Mutation } from "./Mutation";
import type { GraphQLContext } from "../../../../graphql/context";
import type { AttachmentService } from "../../application/AttachmentService";
import type { NoteService } from "../../../notes/application/NoteService";
import { LocalImageStore } from "../../../entities/infrastructure/LocalImageStore";
import type { CampaignMemberService } from "../../../campaignMembers/application/CampaignMemberService";
import type { EntityService } from "../../../entities/application/EntityService";
import { RequestCache } from "../../../../graphql/requestCache";

function makeAttachmentService(): AttachmentService {
  return {
    createAttachment: vi.fn(),
    getAttachment: vi.fn(),
    listByNote: vi.fn(),
    deleteAttachment: vi.fn(),
  } as unknown as AttachmentService;
}

function makeNoteService(): NoteService {
  return {
    createNote: vi.fn(),
    updateNote: vi.fn(),
    deleteNote: vi.fn(),
    getNote: vi.fn(),
    listNotes: vi.fn(),
  } as unknown as NoteService;
}

function makeImageStorage(): LocalImageStore {
  return {
    save: vi.fn(),
    delete: vi.fn().mockResolvedValue(undefined),
    saveAndCommit: LocalImageStore.prototype.saveAndCommit,
  } as unknown as LocalImageStore;
}

function makeCampaignMemberService(): CampaignMemberService {
  return { getMembership: vi.fn() } as unknown as CampaignMemberService;
}

function makeContext(
  attachmentService: AttachmentService,
  noteService: NoteService,
  imageStorage: LocalImageStore,
  campaignMemberService: CampaignMemberService,
  currentUser: User | null,
): GraphQLContext {
  return {
    // Always-allow limiter: throttling has its own tests
    // (graphql/rateLimitGuard.test.ts, graphql/rateLimit.test.ts).
    clientIp: "127.0.0.1",
    rateLimiter: {
      consume: vi.fn().mockResolvedValue({ allowed: true, retryAfterMs: 0 }),
    },
    attachmentService,
    noteService,
    imageStorage,
    campaignMemberService,
    currentUser,
    requestCache: new RequestCache(
      {} as unknown as EntityService,
      campaignMemberService,
    ),
  } as GraphQLContext;
}

const loggedOutUser = null;
const authenticatedUser = User.create({
  email: "user@example.com",
  password: "hashed-password-placeholder",
});

const membership = CampaignMember.create({
  campaignId: "campaign-1",
  userId: authenticatedUser.Id,
  role: "PLAYER",
});

const note = Note.create({
  campaignId: "campaign-1",
  authorId: authenticatedUser.Id,
  title: "Session 1 prep",
});

// A different author, whose SHARED note the current user can view but not edit.
const otherAuthor = User.create({
  email: "other@example.com",
  password: "hashed-password-placeholder",
});

// SHARED (the Note.create default): viewable by every member of the campaign,
// but only its author or a Storyteller-tier role may edit it — and therefore
// only they may add or remove its attachments (KAN-231).
const sharedNoteByOther = Note.create({
  campaignId: "campaign-1",
  authorId: otherAuthor.Id,
  title: "Storyteller handout",
});

const observerMembership = CampaignMember.create({
  campaignId: "campaign-1",
  userId: authenticatedUser.Id,
  role: "OBSERVER",
});

const nonAuthorPlayerMembership = CampaignMember.create({
  campaignId: "campaign-1",
  userId: authenticatedUser.Id,
  role: "PLAYER",
});

const storytellerMembership = CampaignMember.create({
  campaignId: "campaign-1",
  userId: authenticatedUser.Id,
  role: "STORYTELLER",
});

const file = {
  name: "portrait.png",
  type: "image/png",
  size: 8,
  arrayBuffer: async () => new ArrayBuffer(8),
} as File;

describe("attachments Mutation.uploadNoteAttachment", () => {
  it("rejects with UNAUTHENTICATED when logged out", async () => {
    const attachmentService = makeAttachmentService();
    const noteService = makeNoteService();
    const imageStorage = makeImageStorage();
    const campaignMemberService = makeCampaignMemberService();
    const context = makeContext(
      attachmentService,
      noteService,
      imageStorage,
      campaignMemberService,
      loggedOutUser,
    );

    await expect(
      Mutation.uploadNoteAttachment(
        undefined,
        { noteId: "note-1", file },
        context,
      ),
    ).rejects.toMatchObject({
      extensions: { code: "UNAUTHENTICATED" },
    });
    expect(imageStorage.save).not.toHaveBeenCalled();
    expect(attachmentService.createAttachment).not.toHaveBeenCalled();
  });

  it("rejects with FORBIDDEN when not a member of the note's campaign", async () => {
    const attachmentService = makeAttachmentService();
    const noteService = makeNoteService();
    const imageStorage = makeImageStorage();
    const campaignMemberService = makeCampaignMemberService();
    vi.mocked(noteService.getNote).mockResolvedValue(note);
    vi.mocked(campaignMemberService.getMembership).mockResolvedValue(null);
    const context = makeContext(
      attachmentService,
      noteService,
      imageStorage,
      campaignMemberService,
      authenticatedUser,
    );

    await expect(
      Mutation.uploadNoteAttachment(
        undefined,
        { noteId: "note-1", file },
        context,
      ),
    ).rejects.toMatchObject({ extensions: { code: "FORBIDDEN" } });
    expect(imageStorage.save).not.toHaveBeenCalled();
    expect(attachmentService.createAttachment).not.toHaveBeenCalled();
  });

  it("saves the file and creates the attachment when the user is a campaign member", async () => {
    const attachmentService = makeAttachmentService();
    const noteService = makeNoteService();
    const imageStorage = makeImageStorage();
    const campaignMemberService = makeCampaignMemberService();
    vi.mocked(noteService.getNote).mockResolvedValue(note);
    vi.mocked(campaignMemberService.getMembership).mockResolvedValue(
      membership,
    );
    vi.mocked(imageStorage.save).mockResolvedValue({
      url: "/uploads/note-1/a.png",
      sizeBytes: 8,
    });
    const created = Attachment.create({
      noteId: "note-1",
      url: "/uploads/note-1/a.png",
      fileName: "portrait.png",
      mimeType: "image/png",
      sizeBytes: 8,
    });
    vi.mocked(attachmentService.createAttachment).mockResolvedValue(created);
    const context = makeContext(
      attachmentService,
      noteService,
      imageStorage,
      campaignMemberService,
      authenticatedUser,
    );

    const result = await Mutation.uploadNoteAttachment(
      undefined,
      { noteId: "note-1", file },
      context,
    );

    expect(imageStorage.save).toHaveBeenCalledWith("note-1", file);
    expect(attachmentService.createAttachment).toHaveBeenCalledWith({
      noteId: "note-1",
      url: "/uploads/note-1/a.png",
      fileName: "portrait.png",
      mimeType: "image/png",
      sizeBytes: 8,
    });
    expect(result).toBe(created);
  });

  it("rejects with FORBIDDEN when an OBSERVER uploads to a note they can view but not edit", async () => {
    const attachmentService = makeAttachmentService();
    const noteService = makeNoteService();
    const imageStorage = makeImageStorage();
    const campaignMemberService = makeCampaignMemberService();
    vi.mocked(noteService.getNote).mockResolvedValue(sharedNoteByOther);
    vi.mocked(campaignMemberService.getMembership).mockResolvedValue(
      observerMembership,
    );
    const context = makeContext(
      attachmentService,
      noteService,
      imageStorage,
      campaignMemberService,
      authenticatedUser,
    );

    await expect(
      Mutation.uploadNoteAttachment(
        undefined,
        { noteId: "note-1", file },
        context,
      ),
    ).rejects.toMatchObject({ extensions: { code: "FORBIDDEN" } });
    expect(imageStorage.save).not.toHaveBeenCalled();
    expect(attachmentService.createAttachment).not.toHaveBeenCalled();
  });

  it("rejects with FORBIDDEN when a non-author PLAYER uploads to another member's note", async () => {
    const attachmentService = makeAttachmentService();
    const noteService = makeNoteService();
    const imageStorage = makeImageStorage();
    const campaignMemberService = makeCampaignMemberService();
    vi.mocked(noteService.getNote).mockResolvedValue(sharedNoteByOther);
    vi.mocked(campaignMemberService.getMembership).mockResolvedValue(
      nonAuthorPlayerMembership,
    );
    const context = makeContext(
      attachmentService,
      noteService,
      imageStorage,
      campaignMemberService,
      authenticatedUser,
    );

    await expect(
      Mutation.uploadNoteAttachment(
        undefined,
        { noteId: "note-1", file },
        context,
      ),
    ).rejects.toMatchObject({ extensions: { code: "FORBIDDEN" } });
    expect(imageStorage.save).not.toHaveBeenCalled();
    expect(attachmentService.createAttachment).not.toHaveBeenCalled();
  });

  it("allows a Storyteller to upload to another member's note", async () => {
    const attachmentService = makeAttachmentService();
    const noteService = makeNoteService();
    const imageStorage = makeImageStorage();
    const campaignMemberService = makeCampaignMemberService();
    vi.mocked(noteService.getNote).mockResolvedValue(sharedNoteByOther);
    vi.mocked(campaignMemberService.getMembership).mockResolvedValue(
      storytellerMembership,
    );
    vi.mocked(imageStorage.save).mockResolvedValue({
      url: "/uploads/note-1/a.png",
      sizeBytes: 8,
    });
    const created = Attachment.create({
      noteId: "note-1",
      url: "/uploads/note-1/a.png",
      fileName: "portrait.png",
      mimeType: "image/png",
      sizeBytes: 8,
    });
    vi.mocked(attachmentService.createAttachment).mockResolvedValue(created);
    const context = makeContext(
      attachmentService,
      noteService,
      imageStorage,
      campaignMemberService,
      authenticatedUser,
    );

    const result = await Mutation.uploadNoteAttachment(
      undefined,
      { noteId: "note-1", file },
      context,
    );

    expect(imageStorage.save).toHaveBeenCalledWith("note-1", file);
    expect(attachmentService.createAttachment).toHaveBeenCalled();
    expect(result).toBe(created);
  });
});

describe("attachments Mutation.deleteAttachment", () => {
  const attachment = Attachment.create({
    noteId: "note-1",
    url: "/uploads/note-1/a.png",
    fileName: "portrait.png",
    mimeType: "image/png",
    sizeBytes: 8,
  });

  it("rejects with UNAUTHENTICATED when logged out", async () => {
    const attachmentService = makeAttachmentService();
    const noteService = makeNoteService();
    const imageStorage = makeImageStorage();
    const campaignMemberService = makeCampaignMemberService();
    const context = makeContext(
      attachmentService,
      noteService,
      imageStorage,
      campaignMemberService,
      loggedOutUser,
    );

    await expect(
      Mutation.deleteAttachment(undefined, { id: "attachment-1" }, context),
    ).rejects.toMatchObject({
      extensions: { code: "UNAUTHENTICATED" },
    });
    expect(attachmentService.deleteAttachment).not.toHaveBeenCalled();
  });

  it("rejects with NOT_FOUND (not FORBIDDEN) when not a member of the attachment's note campaign, to avoid leaking existence across campaigns", async () => {
    const attachmentService = makeAttachmentService();
    const noteService = makeNoteService();
    const imageStorage = makeImageStorage();
    const campaignMemberService = makeCampaignMemberService();
    vi.mocked(attachmentService.getAttachment).mockResolvedValue(attachment);
    vi.mocked(noteService.getNote).mockResolvedValue(note);
    vi.mocked(campaignMemberService.getMembership).mockResolvedValue(null);
    const context = makeContext(
      attachmentService,
      noteService,
      imageStorage,
      campaignMemberService,
      authenticatedUser,
    );

    await expect(
      Mutation.deleteAttachment(undefined, { id: "attachment-1" }, context),
    ).rejects.toMatchObject({ extensions: { code: "NOT_FOUND" } });
    expect(attachmentService.deleteAttachment).not.toHaveBeenCalled();
  });

  it("deletes the attachment and returns true when the user is a campaign member", async () => {
    const attachmentService = makeAttachmentService();
    const noteService = makeNoteService();
    const imageStorage = makeImageStorage();
    const campaignMemberService = makeCampaignMemberService();
    vi.mocked(attachmentService.getAttachment).mockResolvedValue(attachment);
    vi.mocked(noteService.getNote).mockResolvedValue(note);
    vi.mocked(campaignMemberService.getMembership).mockResolvedValue(
      membership,
    );
    vi.mocked(attachmentService.deleteAttachment).mockResolvedValue(undefined);
    const context = makeContext(
      attachmentService,
      noteService,
      imageStorage,
      campaignMemberService,
      authenticatedUser,
    );

    const result = await Mutation.deleteAttachment(
      undefined,
      { id: "attachment-1" },
      context,
    );

    expect(attachmentService.deleteAttachment).toHaveBeenCalledWith(
      "attachment-1",
    );
    expect(result).toBe(true);
  });

  it("rejects with FORBIDDEN (not NOT_FOUND) when an OBSERVER deletes an attachment on a note they can view", async () => {
    // The observer can see the note, so its attachment's existence is not a
    // secret: masking as NOT_FOUND here would be dishonest. Only the
    // cannot-view case is masked (see the not-a-member test above).
    const attachmentService = makeAttachmentService();
    const noteService = makeNoteService();
    const imageStorage = makeImageStorage();
    const campaignMemberService = makeCampaignMemberService();
    vi.mocked(attachmentService.getAttachment).mockResolvedValue(attachment);
    vi.mocked(noteService.getNote).mockResolvedValue(sharedNoteByOther);
    vi.mocked(campaignMemberService.getMembership).mockResolvedValue(
      observerMembership,
    );
    const context = makeContext(
      attachmentService,
      noteService,
      imageStorage,
      campaignMemberService,
      authenticatedUser,
    );

    await expect(
      Mutation.deleteAttachment(undefined, { id: "attachment-1" }, context),
    ).rejects.toMatchObject({ extensions: { code: "FORBIDDEN" } });
    expect(attachmentService.deleteAttachment).not.toHaveBeenCalled();
  });

  it("rejects with FORBIDDEN when a non-author PLAYER deletes an attachment on another member's note", async () => {
    const attachmentService = makeAttachmentService();
    const noteService = makeNoteService();
    const imageStorage = makeImageStorage();
    const campaignMemberService = makeCampaignMemberService();
    vi.mocked(attachmentService.getAttachment).mockResolvedValue(attachment);
    vi.mocked(noteService.getNote).mockResolvedValue(sharedNoteByOther);
    vi.mocked(campaignMemberService.getMembership).mockResolvedValue(
      nonAuthorPlayerMembership,
    );
    const context = makeContext(
      attachmentService,
      noteService,
      imageStorage,
      campaignMemberService,
      authenticatedUser,
    );

    await expect(
      Mutation.deleteAttachment(undefined, { id: "attachment-1" }, context),
    ).rejects.toMatchObject({ extensions: { code: "FORBIDDEN" } });
    expect(attachmentService.deleteAttachment).not.toHaveBeenCalled();
  });

  it("allows a Storyteller to delete an attachment on another member's note", async () => {
    const attachmentService = makeAttachmentService();
    const noteService = makeNoteService();
    const imageStorage = makeImageStorage();
    const campaignMemberService = makeCampaignMemberService();
    vi.mocked(attachmentService.getAttachment).mockResolvedValue(attachment);
    vi.mocked(noteService.getNote).mockResolvedValue(sharedNoteByOther);
    vi.mocked(campaignMemberService.getMembership).mockResolvedValue(
      storytellerMembership,
    );
    vi.mocked(attachmentService.deleteAttachment).mockResolvedValue(undefined);
    const context = makeContext(
      attachmentService,
      noteService,
      imageStorage,
      campaignMemberService,
      authenticatedUser,
    );

    const result = await Mutation.deleteAttachment(
      undefined,
      { id: "attachment-1" },
      context,
    );

    expect(attachmentService.deleteAttachment).toHaveBeenCalledWith(
      "attachment-1",
    );
    expect(result).toBe(true);
  });
});
