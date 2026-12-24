import { describe, expect, it, vi } from "vitest";
import {
  CampaignMember,
  Note,
  NoteVisibility,
  NotFoundError,
  User,
  UserId,
} from "@campaignos/domain";
import { Query } from "./Query";
import type { GraphQLContext } from "../../../../graphql/context";
import { RequestCache } from "../../../../graphql/requestCache";
import type { NoteService } from "../../application/NoteService";
import type { CampaignMemberService } from "../../../campaignMembers/application/CampaignMemberService";
import type { EntityService } from "../../../entities/application/EntityService";

function makeNoteService(): NoteService {
  return {
    createNote: vi.fn(),
    updateNote: vi.fn(),
    deleteNote: vi.fn(),
    getNote: vi.fn(),
    listVisibleNotes: vi.fn(),
    listVisibleRoots: vi.fn(),
  } as unknown as NoteService;
}

function makeCampaignMemberService(): CampaignMemberService {
  return { getMembership: vi.fn() } as unknown as CampaignMemberService;
}

function makeContext(
  noteService: NoteService,
  campaignMemberService: CampaignMemberService,
  currentUser: User | null,
): GraphQLContext {
  return {
    noteService,
    campaignMemberService,
    requestCache: new RequestCache(
      {} as unknown as EntityService,
      campaignMemberService,
    ),
    currentUser,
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

describe("notes Query.note", () => {
  it("rejects with UNAUTHENTICATED when logged out", async () => {
    const noteService = makeNoteService();
    const campaignMemberService = makeCampaignMemberService();
    const context = makeContext(
      noteService,
      campaignMemberService,
      loggedOutUser,
    );

    await expect(
      Query.note(undefined, { id: "note-1" }, context),
    ).rejects.toMatchObject({
      extensions: { code: "UNAUTHENTICATED" },
    });
    expect(noteService.getNote).not.toHaveBeenCalled();
  });

  it("rejects with FORBIDDEN when not a member of the note's campaign", async () => {
    const noteService = makeNoteService();
    const campaignMemberService = makeCampaignMemberService();
    const note = Note.create({
      campaignId: "campaign-1",
      authorId: UserId.create(),
      title: "Session 1 prep",
    });
    vi.mocked(noteService.getNote).mockResolvedValue(note);
    vi.mocked(campaignMemberService.getMembership).mockResolvedValue(null);
    const context = makeContext(
      noteService,
      campaignMemberService,
      authenticatedUser,
    );

    await expect(
      Query.note(undefined, { id: note.Id.toString() }, context),
    ).rejects.toMatchObject({ extensions: { code: "FORBIDDEN" } });
  });

  it("returns the note when the user is a campaign member", async () => {
    const noteService = makeNoteService();
    const campaignMemberService = makeCampaignMemberService();
    const note = Note.create({
      campaignId: "campaign-1",
      authorId: UserId.create(),
      title: "Session 1 prep",
    });
    vi.mocked(noteService.getNote).mockResolvedValue(note);
    vi.mocked(campaignMemberService.getMembership).mockResolvedValue(
      membership,
    );
    const context = makeContext(
      noteService,
      campaignMemberService,
      authenticatedUser,
    );

    const result = await Query.note(
      undefined,
      { id: note.Id.toString() },
      context,
    );

    expect(noteService.getNote).toHaveBeenCalledWith(note.Id.toString());
    expect(result).toBe(note);
  });

  it("rejects with FORBIDDEN when a player queries another author's PRIVATE note", async () => {
    const noteService = makeNoteService();
    const campaignMemberService = makeCampaignMemberService();
    const note = Note.create({
      campaignId: "campaign-1",
      authorId: UserId.create(),
      title: "GM secrets",
      visibility: NoteVisibility.PRIVATE,
    });
    vi.mocked(noteService.getNote).mockResolvedValue(note);
    vi.mocked(campaignMemberService.getMembership).mockResolvedValue(
      membership,
    );
    const context = makeContext(
      noteService,
      campaignMemberService,
      authenticatedUser,
    );

    await expect(
      Query.note(undefined, { id: note.Id.toString() }, context),
    ).rejects.toMatchObject({ extensions: { code: "FORBIDDEN" } });
  });

  it("returns a TARGETED note to a named recipient", async () => {
    const noteService = makeNoteService();
    const campaignMemberService = makeCampaignMemberService();
    const note = Note.create({
      campaignId: "campaign-1",
      authorId: UserId.create(),
      title: "Handout for you",
      visibility: NoteVisibility.TARGETED,
      recipientIds: [authenticatedUser.Id],
    });
    vi.mocked(noteService.getNote).mockResolvedValue(note);
    vi.mocked(campaignMemberService.getMembership).mockResolvedValue(
      membership,
    );
    const context = makeContext(
      noteService,
      campaignMemberService,
      authenticatedUser,
    );

    const result = await Query.note(
      undefined,
      { id: note.Id.toString() },
      context,
    );

    expect(result).toBe(note);
  });

  it("translates domain errors into GraphQL errors", async () => {
    const noteService = makeNoteService();
    const campaignMemberService = makeCampaignMemberService();
    vi.mocked(noteService.getNote).mockRejectedValue(
      new NotFoundError("Note not found"),
    );
    const context = makeContext(
      noteService,
      campaignMemberService,
      authenticatedUser,
    );

    await expect(
      Query.note(undefined, { id: "missing" }, context),
    ).rejects.toMatchObject({ extensions: { code: "NOT_FOUND" } });
  });
});

describe("notes Query.notes", () => {
  it("rejects with UNAUTHENTICATED when logged out", async () => {
    const noteService = makeNoteService();
    const campaignMemberService = makeCampaignMemberService();
    const context = makeContext(
      noteService,
      campaignMemberService,
      loggedOutUser,
    );

    await expect(
      Query.notes(undefined, { campaignId: "campaign-1" }, context),
    ).rejects.toMatchObject({
      extensions: { code: "UNAUTHENTICATED" },
    });
    expect(noteService.listVisibleNotes).not.toHaveBeenCalled();
  });

  it("rejects with FORBIDDEN when not a campaign member", async () => {
    const noteService = makeNoteService();
    const campaignMemberService = makeCampaignMemberService();
    vi.mocked(campaignMemberService.getMembership).mockResolvedValue(null);
    const context = makeContext(
      noteService,
      campaignMemberService,
      authenticatedUser,
    );

    await expect(
      Query.notes(undefined, { campaignId: "campaign-1" }, context),
    ).rejects.toMatchObject({ extensions: { code: "FORBIDDEN" } });
    expect(noteService.listVisibleNotes).not.toHaveBeenCalled();
  });

  it("delegates to the service when the user is a campaign member", async () => {
    const noteService = makeNoteService();
    const campaignMemberService = makeCampaignMemberService();
    vi.mocked(campaignMemberService.getMembership).mockResolvedValue(
      membership,
    );
    const notes = [
      Note.create({
        campaignId: "campaign-1",
        authorId: UserId.create(),
        title: "Session 1 prep",
      }),
    ];
    vi.mocked(noteService.listVisibleNotes).mockResolvedValue(notes);
    const context = makeContext(
      noteService,
      campaignMemberService,
      authenticatedUser,
    );

    const result = await Query.notes(
      undefined,
      { campaignId: "campaign-1" },
      context,
    );

    expect(noteService.listVisibleNotes).toHaveBeenCalledWith(
      "campaign-1",
      { userId: membership.UserId, role: "PLAYER" },
      { limit: 500, afterId: undefined },
    );
    expect(result).toEqual(notes);
  });

  /**
   * Aliases turn one document into many root selections, and this resolver
   * returns up to MAX_LIST_RESULTS whole Notes — `content` and all, up to
   * MAX_CONTENT_LENGTH characters each. 250 aliases were 250 concurrent reads
   * of that, which is where the ~125,000 rows came from.
   */
  it("reads the campaign's notes once however many times it is selected", async () => {
    const noteService = makeNoteService();
    const campaignMemberService = makeCampaignMemberService();
    vi.mocked(campaignMemberService.getMembership).mockResolvedValue(
      membership,
    );
    const notes = [
      Note.create({
        campaignId: "campaign-1",
        authorId: UserId.create(),
        title: "Session 1 prep",
      }),
    ];
    vi.mocked(noteService.listVisibleNotes).mockResolvedValue(notes);
    // One context, as a single request has: the cache is per-request, so this
    // is what 250 aliased `notes` selections look like from the resolver's side.
    const context = makeContext(
      noteService,
      campaignMemberService,
      authenticatedUser,
    );

    const results = await Promise.all(
      Array.from({ length: 250 }, () =>
        Query.notes(undefined, { campaignId: "campaign-1" }, context),
      ),
    );

    expect(noteService.listVisibleNotes).toHaveBeenCalledTimes(1);
    // Every alias still gets its answer, and the visibility filter still runs
    // per selection rather than being cached alongside the rows.
    expect(results).toHaveLength(250);
    results.forEach((result) => expect(result).toEqual(notes));
  });

  it("reads separately for a second campaign", async () => {
    const noteService = makeNoteService();
    const campaignMemberService = makeCampaignMemberService();
    vi.mocked(campaignMemberService.getMembership).mockResolvedValue(
      membership,
    );
    vi.mocked(noteService.listVisibleNotes).mockResolvedValue([]);
    const context = makeContext(
      noteService,
      campaignMemberService,
      authenticatedUser,
    );

    await Query.notes(undefined, { campaignId: "campaign-1" }, context);
    await Query.notes(undefined, { campaignId: "campaign-2" }, context);

    expect(noteService.listVisibleNotes).toHaveBeenCalledTimes(2);
  });

  it("does not serve noteRoots from the notes cache", async () => {
    const noteService = makeNoteService();
    const campaignMemberService = makeCampaignMemberService();
    vi.mocked(campaignMemberService.getMembership).mockResolvedValue(
      membership,
    );
    const all = [
      Note.create({
        campaignId: "campaign-1",
        authorId: UserId.create(),
        title: "Child",
      }),
    ];
    vi.mocked(noteService.listVisibleNotes).mockResolvedValue(all);
    vi.mocked(noteService.listVisibleRoots).mockResolvedValue([]);
    const context = makeContext(
      noteService,
      campaignMemberService,
      authenticatedUser,
    );

    // Same campaign, different question — sharing a key between them would
    // hand the whole note tree back as if it were the roots.
    await expect(
      Query.notes(undefined, { campaignId: "campaign-1" }, context),
    ).resolves.toEqual(all);
    await expect(
      Query.noteRoots(undefined, { campaignId: "campaign-1" }, context),
    ).resolves.toEqual([]);
  });

  it("does not post-filter the page: visibility is the repository's job", async () => {
    // Filtering after the page limit is the bug this guards against. The
    // resolver must return the repository's page untouched, so a short page
    // can only mean the end of the list.
    const noteService = makeNoteService();
    const campaignMemberService = makeCampaignMemberService();
    vi.mocked(campaignMemberService.getMembership).mockResolvedValue(
      membership,
    );
    const page = Array.from({ length: 3 }, (_, i) =>
      Note.create({
        campaignId: "campaign-1",
        authorId: UserId.create(),
        title: `n${i}`,
      }),
    );
    vi.mocked(noteService.listVisibleNotes).mockResolvedValue(page);
    const context = makeContext(
      noteService,
      campaignMemberService,
      authenticatedUser,
    );

    const result = await Query.notes(
      undefined,
      { campaignId: "campaign-1" },
      context,
    );

    expect(result).toEqual(page);
  });

  it("passes first/after through and clamps the page size to the hard bound", async () => {
    const noteService = makeNoteService();
    const campaignMemberService = makeCampaignMemberService();
    vi.mocked(campaignMemberService.getMembership).mockResolvedValue(
      membership,
    );
    vi.mocked(noteService.listVisibleNotes).mockResolvedValue([]);
    vi.mocked(noteService.listVisibleRoots).mockResolvedValue([]);
    const context = makeContext(
      noteService,
      campaignMemberService,
      authenticatedUser,
    );

    await Query.notes(
      undefined,
      { campaignId: "campaign-1", first: 20, after: "n-9" },
      context,
    );
    await Query.notes(
      undefined,
      { campaignId: "campaign-1", first: 100000 },
      context,
    );
    await Query.noteRoots(
      undefined,
      { campaignId: "campaign-1", first: 0, after: "n-1" },
      context,
    );

    const viewer = { userId: membership.UserId, role: "PLAYER" };
    expect(noteService.listVisibleNotes).toHaveBeenNthCalledWith(
      1,
      "campaign-1",
      viewer,
      { limit: 20, afterId: "n-9" },
    );
    expect(noteService.listVisibleNotes).toHaveBeenNthCalledWith(
      2,
      "campaign-1",
      viewer,
      { limit: 500, afterId: undefined },
    );
    expect(noteService.listVisibleRoots).toHaveBeenCalledWith(
      "campaign-1",
      viewer,
      { limit: 1, afterId: "n-1" },
    );
  });
});
