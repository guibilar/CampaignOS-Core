import { describe, expect, it, vi } from "vitest";
import {
  CampaignMember,
  Note as DomainNote,
  NotePageCursor,
  NoteVisibility,
  User,
  UserId,
} from "@campaignos/domain";
import { Note } from "./Note";
import type { GraphQLContext } from "../../../../graphql/context";
import { RequestCache } from "../../../../graphql/requestCache";
import type { NoteService } from "../../application/NoteService";
import type { CampaignMemberService } from "../../../campaignMembers/application/CampaignMemberService";
import type { EntityService } from "../../../entities/application/EntityService";

const viewer = User.create({
  email: "player@example.com",
  password: "hashed-password-placeholder",
});

function makeContext(
  parent: DomainNote | null,
  role: "PLAYER" | "STORYTELLER",
) {
  const noteService = {
    getParent: vi.fn().mockResolvedValue(parent),
  } as unknown as NoteService;
  const campaignMemberService = {
    getMembership: vi.fn().mockResolvedValue(
      CampaignMember.create({
        campaignId: "campaign-1",
        userId: viewer.Id,
        role,
      }),
    ),
  } as unknown as CampaignMemberService;

  return {
    noteService,
    context: {
      noteService,
      campaignMemberService,
      requestCache: new RequestCache(
        {} as unknown as EntityService,
        campaignMemberService,
      ),
      currentUser: viewer,
    } as GraphQLContext,
  };
}

function makeNotes(parentVisibility: NoteVisibility) {
  const parent = DomainNote.create({
    campaignId: "campaign-1",
    authorId: UserId.create(),
    title: "GM secrets",
    visibility: parentVisibility,
  });
  const child = DomainNote.create({
    campaignId: "campaign-1",
    authorId: viewer.Id,
    title: "Player notes",
    parentNoteId: parent.Id,
  });
  return { parent, child };
}

describe("Note.parentNoteId", () => {
  it("is null when the viewer cannot see the parent", async () => {
    const { parent, child } = makeNotes(NoteVisibility.PRIVATE);
    const { context } = makeContext(parent, "PLAYER");

    await expect(Note.parentNoteId(child, {}, context)).resolves.toBeNull();
    await expect(Note.parent(child, {}, context)).resolves.toBeNull();
  });

  it("is the parent's id when the viewer can see it", async () => {
    const { parent, child } = makeNotes(NoteVisibility.SHARED);
    const { context } = makeContext(parent, "PLAYER");

    await expect(Note.parentNoteId(child, {}, context)).resolves.toBe(
      parent.Id.toString(),
    );
  });

  it("reads a shared parent once for both fields", async () => {
    const { parent, child } = makeNotes(NoteVisibility.PRIVATE);
    const { context, noteService } = makeContext(parent, "STORYTELLER");

    await Note.parentNoteId(child, {}, context);
    await Note.parent(child, {}, context);

    expect(noteService.getParent).toHaveBeenCalledTimes(1);
  });

  it("is null for a root note without a read", async () => {
    const root = DomainNote.create({
      campaignId: "campaign-1",
      authorId: viewer.Id,
      title: "Root",
    });
    const { context, noteService } = makeContext(null, "PLAYER");

    await expect(Note.parentNoteId(root, {}, context)).resolves.toBeNull();
    expect(noteService.getParent).not.toHaveBeenCalled();
  });
});

describe("Note.hasHiddenParent", () => {
  // parentNoteId reads null for a hidden parent, so without this the client
  // took the note for a root and refused to move it there.
  it("is true for the author's own note under a parent they can't see", async () => {
    const { parent, child } = makeNotes(NoteVisibility.PRIVATE);
    const { context } = makeContext(parent, "PLAYER");

    await expect(Note.hasHiddenParent(child, {}, context)).resolves.toBe(true);
  });

  it("is true under a deleted parent", async () => {
    const { child } = makeNotes(NoteVisibility.SHARED);
    const { context } = makeContext(null, "PLAYER");

    await expect(Note.hasHiddenParent(child, {}, context)).resolves.toBe(true);
  });

  it("is false when the parent is visible", async () => {
    const { parent, child } = makeNotes(NoteVisibility.SHARED);
    const { context } = makeContext(parent, "PLAYER");

    await expect(Note.hasHiddenParent(child, {}, context)).resolves.toBe(false);
  });

  it("is false for a root note", async () => {
    const root = DomainNote.create({
      campaignId: "campaign-1",
      authorId: viewer.Id,
      title: "Root",
    });
    const { context } = makeContext(null, "PLAYER");

    await expect(Note.hasHiddenParent(root, {}, context)).resolves.toBe(false);
  });

  // Telling a viewer who can't move the note would confirm a hidden note
  // exists above it — the thing parentNoteId's redaction withholds.
  it("is false for a viewer who can't edit the note", async () => {
    const parent = DomainNote.create({
      campaignId: "campaign-1",
      authorId: UserId.create(),
      title: "GM secrets",
      visibility: NoteVisibility.PRIVATE,
    });
    const othersChild = DomainNote.create({
      campaignId: "campaign-1",
      authorId: UserId.create(),
      title: "Someone else's",
      parentNoteId: parent.Id,
    });
    const { context } = makeContext(parent, "PLAYER");

    await expect(Note.hasHiddenParent(othersChild, {}, context)).resolves.toBe(
      false,
    );
  });
});

describe("Note.pageCursor", () => {
  it("encodes the note's own (createdAt, id) position, no lookup needed", () => {
    const note = DomainNote.create({
      campaignId: "campaign-1",
      authorId: UserId.create(),
      title: "Handout",
    });

    expect(NotePageCursor.tryDecode(Note.pageCursor(note))).toEqual({
      createdAt: note.CreatedAt,
      id: note.Id.toString(),
    });
  });
});
