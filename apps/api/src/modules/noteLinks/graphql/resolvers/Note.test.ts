import { describe, expect, it, vi } from "vitest";
import {
  CampaignMember,
  Entity as DomainEntity,
  EntityCategory,
  EntityVisibility,
  Note as DomainNote,
  NoteLink,
  NoteVisibility,
  User,
} from "@campaignos/domain";

import { Note } from "./Note";
import type { GraphQLContext } from "../../../../graphql/context";
import { RequestCache } from "../../../../graphql/requestCache";
import type { NoteService } from "../../../notes/application/NoteService";
import type { CampaignMemberService } from "../../../campaignMembers/application/CampaignMemberService";
import type { EntityService } from "../../../entities/application/EntityService";

const author = User.create({
  email: "keeper@example.com",
  password: "hashed-password-placeholder",
});

function membershipFor(role: "STORYTELLER" | "PLAYER"): CampaignMember {
  return CampaignMember.create({
    campaignId: "campaign-1",
    userId: author.Id,
    role,
  });
}

function makeNote(title: string): DomainNote {
  return DomainNote.create({
    campaignId: "campaign-1",
    authorId: author.Id,
    title,
    visibility: NoteVisibility.SHARED,
  });
}

function makeEntity(name: string): DomainEntity {
  return DomainEntity.create({
    campaignId: "campaign-1",
    type: "NPC",
    category: EntityCategory.CHARACTER,
    name,
    visibility: EntityVisibility.PUBLIC,
  });
}

function makeContext({
  listNoteBacklinks = vi.fn().mockResolvedValue([]),
  links = [] as NoteLink[],
  notes = [] as DomainNote[],
  entities = [] as DomainEntity[],
  role = "STORYTELLER" as "STORYTELLER" | "PLAYER",
} = {}) {
  const campaignMemberService = {
    getMembership: vi.fn().mockResolvedValue(membershipFor(role)),
  } as unknown as CampaignMemberService;
  const linksFor = (noteId: string) =>
    links.filter((link) => link.NoteId === noteId);
  const listLinksForNotes = vi.fn(async (noteIds: string[]) => {
    const byNote = new Map<string, NoteLink[]>();
    for (const id of noteIds) {
      if (linksFor(id).length > 0) {
        byNote.set(id, linksFor(id));
      }
    }
    return byNote;
  });
  const byId = <T extends { Id: { toString(): string } }>(
    rows: T[],
    ids: string[],
  ) =>
    new Map(
      rows
        .filter((row) => ids.includes(row.Id.toString()))
        .map((row) => [row.Id.toString(), row] as const),
    );
  const findNotes = vi.fn(async (ids: string[]) => byId(notes, ids));
  const findEntities = vi.fn(async (ids: string[]) => byId(entities, ids));
  const findEntity = vi.fn(
    async (id: string) =>
      entities.find((entity) => entity.Id.toString() === id) ?? null,
  );
  const noteService = {
    listLinksForNotes,
    findNotes,
    listNoteBacklinks,
  } as unknown as NoteService;

  return {
    context: {
      noteService,
      campaignMemberService,
      currentUser: author,
      requestCache: new RequestCache(
        { findEntity, findEntities } as unknown as EntityService,
        campaignMemberService,
      ),
    } as GraphQLContext,
    listNoteBacklinks,
    listLinksForNotes,
    findNotes,
    findEntities,
    findEntity,
  };
}

describe("noteLinks Note.backlinks", () => {
  it("lists the notes that link to this one", async () => {
    const note = makeNote("Ritual Site");
    const linking = makeNote("Session 3 Recap");
    const { context, listNoteBacklinks } = makeContext({
      listNoteBacklinks: vi.fn().mockResolvedValue([linking]),
    });

    await expect(Note.backlinks(note, {}, context)).resolves.toEqual([linking]);
    expect(listNoteBacklinks).toHaveBeenCalledWith(
      "campaign-1",
      note.Id.toString(),
      { userId: author.Id, role: "STORYTELLER" },
      { limit: 500, afterId: undefined },
    );
  });

  it("passes first/after through and clamps the page size to the hard bound", async () => {
    const note = makeNote("Ritual Site");
    const { context, listNoteBacklinks } = makeContext();

    await Note.backlinks(note, { first: 20, after: "n-9" }, context);
    await Note.backlinks(note, { first: 100000 }, context);

    expect(listNoteBacklinks).toHaveBeenNthCalledWith(
      1,
      "campaign-1",
      note.Id.toString(),
      { userId: author.Id, role: "STORYTELLER" },
      { limit: 20, afterId: "n-9" },
    );
    expect(listNoteBacklinks).toHaveBeenNthCalledWith(
      2,
      "campaign-1",
      note.Id.toString(),
      { userId: author.Id, role: "STORYTELLER" },
      { limit: 500, afterId: undefined },
    );
  });

  /**
   * The memoization the cycle depends on. `backlinks` re-enters `Note`, so a
   * single query reaches the same note along as many paths as the graph has;
   * uncached that is one database read per path. One read per distinct id is
   * what turns O(fan-out^depth) reads into O(distinct notes).
   */
  it("reads a note's backlinks once per request however many paths reach it", async () => {
    const note = makeNote("Ritual Site");
    const { context, listNoteBacklinks } = makeContext();

    await Promise.all([
      Note.backlinks(note, {}, context),
      Note.backlinks(note, {}, context),
      Note.backlinks(note, {}, context),
    ]);

    expect(listNoteBacklinks).toHaveBeenCalledTimes(1);
  });

  it("still reads once per distinct note", async () => {
    const { context, listNoteBacklinks } = makeContext();

    await Note.backlinks(makeNote("One"), {}, context);
    await Note.backlinks(makeNote("Two"), {}, context);

    expect(listNoteBacklinks).toHaveBeenCalledTimes(2);
  });

  it("answers a whole page of notes' first backlink pages with one read", async () => {
    const page = [0, 1, 2].map((index) => makeNote(`Note ${index}`));
    const linking = makeNote("Recap");
    const { context, listNoteBacklinks } = makeContext();
    const listNoteBacklinksForNotes = vi.fn(
      async () => new Map([[page[1].Id.toString(), [linking]]]),
    );
    Object.assign(context.noteService, { listNoteBacklinksForNotes });

    const results = await Promise.all(
      page.map((note) => Note.backlinks(note, {}, context)),
    );

    expect(results).toEqual([[], [linking], []]);
    expect(listNoteBacklinksForNotes).toHaveBeenCalledTimes(1);
    expect(listNoteBacklinksForNotes).toHaveBeenCalledWith(
      "campaign-1",
      page.map((note) => note.Id.toString()),
      { userId: author.Id, role: "STORYTELLER" },
      500,
    );
    expect(listNoteBacklinks).not.toHaveBeenCalled();
  });

  it("pages after a cursor through the single read, one note at a time", async () => {
    const page = [0, 1].map((index) => makeNote(`Note ${index}`));
    const { context, listNoteBacklinks } = makeContext();
    const listNoteBacklinksForNotes = vi.fn();
    Object.assign(context.noteService, { listNoteBacklinksForNotes });

    await Promise.all(
      page.map((note) => Note.backlinks(note, { after: "n-1" }, context)),
    );

    expect(listNoteBacklinks).toHaveBeenCalledTimes(2);
    expect(listNoteBacklinksForNotes).not.toHaveBeenCalled();
  });

  it("tells the service who is reading and returns its page untouched", async () => {
    // Visibility is applied by the repository inside the query, before the
    // page limit (covered by the repository integration tests); filtering the
    // page again here is what used to make a short page ambiguous.
    const note = makeNote("Ritual Site");
    const visible = makeNote("Shared recap");
    const { context, listNoteBacklinks } = makeContext({
      listNoteBacklinks: vi.fn().mockResolvedValue([visible]),
      role: "PLAYER",
    });

    await expect(Note.backlinks(note, {}, context)).resolves.toEqual([visible]);
    expect(listNoteBacklinks).toHaveBeenCalledWith(
      "campaign-1",
      note.Id.toString(),
      { userId: author.Id, role: "PLAYER" },
      { limit: 500, afterId: undefined },
    );
  });
});

describe("noteLinks Note.linkedNotes", () => {
  it("lists the notes this one links to, in link order, dropping missing ones", async () => {
    const note = makeNote("Session 3 Recap");
    const first = makeNote("Ritual Site");
    const second = makeNote("The Cellar");
    const deleted = makeNote("Gone");
    const { context } = makeContext({
      links: [
        NoteLink.create({
          noteId: note.Id.toString(),
          targetNoteId: second.Id.toString(),
        }),
        NoteLink.create({
          noteId: note.Id.toString(),
          targetNoteId: deleted.Id.toString(),
        }),
        NoteLink.create({
          noteId: note.Id.toString(),
          targetNoteId: first.Id.toString(),
        }),
      ],
      notes: [first, second],
    });

    await expect(Note.linkedNotes(note, {}, context)).resolves.toEqual([
      second,
      first,
    ]);
  });

  it("reads a note's outbound links once per request", async () => {
    const note = makeNote("Session 3 Recap");
    const { context, listLinksForNotes } = makeContext();

    await Promise.all([
      Note.linkedNotes(note, {}, context),
      Note.linkedNotes(note, {}, context),
      // linkedEntities starts from the same links.
      Note.linkedEntities(note, {}, context),
    ]);

    expect(listLinksForNotes).toHaveBeenCalledTimes(1);
  });

  it("reads a whole page of notes' links and targets in one batch each", async () => {
    const page = [0, 1, 2, 3, 4].map((index) => makeNote(`Note ${index}`));
    const targets = page.map((_note, index) => makeNote(`Target ${index}`));
    const { context, listLinksForNotes, findNotes } = makeContext({
      links: page.map((note, index) =>
        NoteLink.create({
          noteId: note.Id.toString(),
          targetNoteId: targets[index].Id.toString(),
        }),
      ),
      notes: targets,
    });

    const results = await Promise.all(
      page.map((note) => Note.linkedNotes(note, {}, context)),
    );

    expect(results).toEqual(targets.map((target) => [target]));
    expect(listLinksForNotes).toHaveBeenCalledTimes(1);
    expect(findNotes).toHaveBeenCalledTimes(1);
  });

  it("still filters the targets by the viewer's visibility", async () => {
    const note = makeNote("Session 3 Recap");
    const hidden = DomainNote.create({
      campaignId: "campaign-1",
      authorId: User.create({
        email: "other@example.com",
        password: "hashed-password-placeholder",
      }).Id,
      title: "Storyteller's eyes only",
      visibility: NoteVisibility.PRIVATE,
    });
    const { context } = makeContext({
      links: [
        NoteLink.create({
          noteId: note.Id.toString(),
          targetNoteId: hidden.Id.toString(),
        }),
      ],
      notes: [hidden],
      role: "PLAYER",
    });

    await expect(Note.linkedNotes(note, {}, context)).resolves.toEqual([]);
  });
});

describe("noteLinks Note.linkedEntities", () => {
  it("lists the entities this note links to", async () => {
    const note = makeNote("Session 3 Recap");
    const entity = makeEntity("Professor Armitage");
    const { context } = makeContext({
      links: [
        NoteLink.create({
          noteId: note.Id.toString(),
          targetEntityId: entity.Id.toString(),
        }),
      ],
      entities: [entity],
    });

    await expect(Note.linkedEntities(note, {}, context)).resolves.toEqual([
      entity,
    ]);
  });

  // linkedEntities is half of the second cycle: Note -> Entity ->
  // Entity.backlinks -> Note. It is memoized for the same reason.
  it("reads a note's linked entities once per request", async () => {
    const note = makeNote("Session 3 Recap");
    const { context, listLinksForNotes } = makeContext();

    await Promise.all([
      Note.linkedEntities(note, {}, context),
      Note.linkedEntities(note, {}, context),
    ]);

    expect(listLinksForNotes).toHaveBeenCalledTimes(1);
  });

  it("hydrates every linked entity on a page with one batched read", async () => {
    const page = [0, 1, 2].map((index) => makeNote(`Note ${index}`));
    const entities = page.map((_note, index) => makeEntity(`NPC ${index}`));
    const { context, findEntities, findEntity } = makeContext({
      links: page.map((note, index) =>
        NoteLink.create({
          noteId: note.Id.toString(),
          targetEntityId: entities[index].Id.toString(),
        }),
      ),
      entities,
    });

    const results = await Promise.all(
      page.map((note) => Note.linkedEntities(note, {}, context)),
    );

    expect(results).toEqual(entities.map((entity) => [entity]));
    expect(findEntities).toHaveBeenCalledTimes(1);
    expect(findEntity).not.toHaveBeenCalled();
  });

  it("drops a linked entity the viewer can't see", async () => {
    const note = makeNote("Session 3 Recap");
    const hidden = DomainEntity.create({
      campaignId: "campaign-1",
      type: "NPC",
      category: EntityCategory.CHARACTER,
      name: "The Betrayer",
      visibility: EntityVisibility.STORYTELLER,
    });
    const { context } = makeContext({
      links: [
        NoteLink.create({
          noteId: note.Id.toString(),
          targetEntityId: hidden.Id.toString(),
        }),
      ],
      entities: [hidden],
      role: "PLAYER",
    });

    await expect(Note.linkedEntities(note, {}, context)).resolves.toEqual([]);
  });
});
