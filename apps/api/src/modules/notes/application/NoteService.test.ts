import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  CampaignMember,
  CampaignMemberRepository,
  Entity,
  EntityCategory,
  EntityRepository,
  EntityVisibility,
  NotFoundError,
  Note,
  NoteId,
  NoteLink,
  NoteLinkRepository,
  NoteRepository,
  NoteVisibility,
  NOTE_CHANGED_MESSAGE,
  UserId,
  ValidationError,
} from "@campaignos/domain";
import { NoteService } from "./NoteService";

function makeRepository(): NoteRepository {
  const repo: NoteRepository = {
    findById: vi.fn(),
    findByIds: vi.fn(),
    findVisiblePage: vi.fn().mockResolvedValue([]),
    findAudienceBacklinkIds: vi.fn().mockResolvedValue([]),
    findByTitle: vi.fn().mockResolvedValue([]),
    findChildrenPage: vi.fn().mockResolvedValue([]),
    create: vi.fn(),
    update: vi.fn(),
    softDelete: vi.fn().mockResolvedValue(true),
    deleteTree: vi.fn().mockResolvedValue([]),
    withMoveLock: vi.fn(async (_campaignId, run) => run(setParent, repo)),
    createWithLinks: vi.fn(),
    updateWithLinks: vi.fn(),
  };
  return repo;
}

// The write `withMoveLock` hands its callback; the fake lock calls it with
// this spy so a test can see exactly which parent was written.
const setParent = vi.fn(async () => undefined);

function makeEntityRepository(): EntityRepository {
  return {
    findById: vi.fn(),
    findByIds: vi.fn(),
    findByCampaign: vi.fn(),
    existsByName: vi.fn(),
    findByName: vi.fn().mockResolvedValue(null),
    create: vi.fn(),
    update: vi.fn(),
  };
}

function makeNoteLinkRepository(): NoteLinkRepository {
  return {
    findByNote: vi.fn().mockResolvedValue([]),
    replaceForNote: vi.fn(),
    deleteByNote: vi.fn(),
    deleteByTargetEntity: vi.fn(),
  };
}

function makeCampaignMemberRepository(): CampaignMemberRepository {
  return {
    listByCampaign: vi.fn().mockResolvedValue([]),
    findByCampaignAndUser: vi.fn().mockResolvedValue(null),
    findByCampaignAndUsers: vi.fn().mockResolvedValue([]),
    create: vi.fn(),
    update: vi.fn(),
    delete: vi.fn(),
    transferOwnership: vi.fn(),
  };
}

// The deleting user; the author of every note these tests build, so every
// descendant is one they may edit unless a test says otherwise.
function editorFor(userId: string) {
  return { userId: UserId.fromString(userId), role: "PLAYER" as const };
}

const createDto = {
  campaignId: "campaign-1",
  authorId: UserId.create().toString(),
  title: "Session 1 prep",
  content: "Some markdown content.",
};

describe("NoteService", () => {
  let repository: NoteRepository;
  let entityRepository: EntityRepository;
  let noteLinkRepository: NoteLinkRepository;
  let campaignMemberRepository: CampaignMemberRepository;
  let service: NoteService;
  let onNotesRewritten: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    setParent.mockClear();
    repository = makeRepository();
    entityRepository = makeEntityRepository();
    noteLinkRepository = makeNoteLinkRepository();
    campaignMemberRepository = makeCampaignMemberRepository();
    onNotesRewritten = vi.fn();
    service = new NoteService(
      repository,
      entityRepository,
      noteLinkRepository,
      campaignMemberRepository,
      onNotesRewritten,
    );
  });

  describe("createNote", () => {
    it("creates the note and persists it", async () => {
      const note = await service.createNote(createDto);

      expect(note.Title).toBe("Session 1 prep");
      expect(note.Content).toBe("Some markdown content.");
      expect(note.AuthorId.toString()).toBe(createDto.authorId);
      expect(repository.createWithLinks).toHaveBeenCalledWith(note, []);
    });

    it("defaults content to an empty string when omitted", async () => {
      const note = await service.createNote({
        campaignId: "campaign-1",
        authorId: UserId.create().toString(),
        title: "Blank note",
      });

      expect(note.Content).toBe("");
    });

    it("defaults visibility to SHARED", async () => {
      const note = await service.createNote(createDto);

      expect(note.Visibility).toBe(NoteVisibility.SHARED);
      expect(note.RecipientIds).toEqual([]);
    });

    it("creates a TARGETED note when the recipients are campaign members", async () => {
      const recipient = UserId.create();
      vi.mocked(
        campaignMemberRepository.findByCampaignAndUsers,
      ).mockResolvedValue([
        CampaignMember.create({
          campaignId: createDto.campaignId,
          userId: recipient,
          role: "PLAYER",
        }),
      ]);

      const note = await service.createNote({
        ...createDto,
        visibility: NoteVisibility.TARGETED,
        recipientIds: [recipient.toString()],
      });

      expect(note.Visibility).toBe(NoteVisibility.TARGETED);
      expect(note.RecipientIds.map((id) => id.toString())).toEqual([
        recipient.toString(),
      ]);
      expect(
        campaignMemberRepository.findByCampaignAndUsers,
      ).toHaveBeenCalledWith(createDto.campaignId, expect.anything());
    });

    it("refuses recipients on a non-targeted note without looking them up", async () => {
      await expect(
        service.createNote({
          ...createDto,
          visibility: NoteVisibility.SHARED,
          recipientIds: [UserId.create().toString()],
        }),
      ).rejects.toThrow("Only targeted notes can have recipients.");
      expect(
        campaignMemberRepository.findByCampaignAndUsers,
      ).not.toHaveBeenCalled();
    });

    it("dedupes and caps recipients before one membership read", async () => {
      const recipient = UserId.create();
      vi.mocked(
        campaignMemberRepository.findByCampaignAndUsers,
      ).mockResolvedValue([
        CampaignMember.create({
          campaignId: createDto.campaignId,
          userId: recipient,
          role: "PLAYER",
        }),
      ]);

      const note = await service.createNote({
        ...createDto,
        visibility: NoteVisibility.TARGETED,
        recipientIds: Array(5000).fill(recipient.toString()),
      });

      expect(note.RecipientIds).toHaveLength(1);
      expect(
        campaignMemberRepository.findByCampaignAndUsers,
      ).toHaveBeenCalledTimes(1);

      await expect(
        service.createNote({
          ...createDto,
          visibility: NoteVisibility.TARGETED,
          recipientIds: Array.from({ length: 101 }, (_, i) => `user-${i}`),
        }),
      ).rejects.toThrow("cannot have more than 100 recipients");
      expect(
        campaignMemberRepository.findByCampaignAndUsers,
      ).toHaveBeenCalledTimes(1);
    });

    it("rejects recipients who are not campaign members", async () => {
      await expect(
        service.createNote({
          ...createDto,
          visibility: NoteVisibility.TARGETED,
          recipientIds: [UserId.create().toString()],
        }),
      ).rejects.toThrow("All note recipients must be members of the campaign.");
      expect(repository.createWithLinks).not.toHaveBeenCalled();
    });
  });

  describe("updateNote", () => {
    it("throws NotFoundError when the note does not exist", async () => {
      vi.mocked(repository.findById).mockResolvedValue(null);

      await expect(service.updateNote({ id: "missing" })).rejects.toThrow(
        NotFoundError,
      );
    });

    it("updates title and content", async () => {
      const note = Note.create({
        campaignId: createDto.campaignId,
        authorId: UserId.fromString(createDto.authorId),
        title: createDto.title,
      });
      vi.mocked(repository.findById).mockResolvedValue(note);

      const updated = await service.updateNote({
        id: note.Id.toString(),
        title: "Renamed",
        content: "Updated content",
      });

      expect(updated.Title).toBe("Renamed");
      expect(updated.Content).toBe("Updated content");
      expect(repository.updateWithLinks).toHaveBeenCalledWith(note, []);
    });

    it("changes visibility to PRIVATE and clears stale recipients", async () => {
      const recipient = UserId.create();
      const note = Note.create({
        campaignId: createDto.campaignId,
        authorId: UserId.fromString(createDto.authorId),
        title: createDto.title,
        visibility: NoteVisibility.TARGETED,
        recipientIds: [recipient],
      });
      vi.mocked(repository.findById).mockResolvedValue(note);

      const updated = await service.updateNote({
        id: note.Id.toString(),
        visibility: NoteVisibility.PRIVATE,
      });

      expect(updated.Visibility).toBe(NoteVisibility.PRIVATE);
      expect(updated.RecipientIds).toEqual([]);
    });

    it("keeps existing recipients when visibility stays TARGETED and no recipients are sent", async () => {
      const recipient = UserId.create();
      const note = Note.create({
        campaignId: createDto.campaignId,
        authorId: UserId.fromString(createDto.authorId),
        title: createDto.title,
        visibility: NoteVisibility.TARGETED,
        recipientIds: [recipient],
      });
      vi.mocked(repository.findById).mockResolvedValue(note);

      const updated = await service.updateNote({
        id: note.Id.toString(),
        visibility: NoteVisibility.TARGETED,
      });

      expect(updated.RecipientIds.map((id) => id.toString())).toEqual([
        recipient.toString(),
      ]);
    });

    it("replaces recipients after validating campaign membership", async () => {
      const oldRecipient = UserId.create();
      const newRecipient = UserId.create();
      const note = Note.create({
        campaignId: createDto.campaignId,
        authorId: UserId.fromString(createDto.authorId),
        title: createDto.title,
        visibility: NoteVisibility.TARGETED,
        recipientIds: [oldRecipient],
      });
      vi.mocked(repository.findById).mockResolvedValue(note);
      vi.mocked(
        campaignMemberRepository.findByCampaignAndUsers,
      ).mockResolvedValue([
        CampaignMember.create({
          campaignId: createDto.campaignId,
          userId: newRecipient,
          role: "PLAYER",
        }),
      ]);

      const updated = await service.updateNote({
        id: note.Id.toString(),
        recipientIds: [newRecipient.toString()],
      });

      expect(updated.RecipientIds.map((id) => id.toString())).toEqual([
        newRecipient.toString(),
      ]);
    });

    it("rejects a recipient update naming a non-member", async () => {
      const note = Note.create({
        campaignId: createDto.campaignId,
        authorId: UserId.fromString(createDto.authorId),
        title: createDto.title,
        visibility: NoteVisibility.TARGETED,
        recipientIds: [UserId.create()],
      });
      vi.mocked(repository.findById).mockResolvedValue(note);

      await expect(
        service.updateNote({
          id: note.Id.toString(),
          recipientIds: [UserId.create().toString()],
        }),
      ).rejects.toThrow("All note recipients must be members of the campaign.");
      expect(repository.updateWithLinks).not.toHaveBeenCalled();
    });
  });

  describe("deleteNote", () => {
    it("throws NotFoundError when the note was already gone", async () => {
      vi.mocked(repository.deleteTree).mockResolvedValue(null);

      await expect(
        service.deleteNote(
          NoteId.create().toString(),
          editorFor(createDto.authorId),
        ),
      ).rejects.toThrow(NotFoundError);
    });

    it("deletes the tree in one repository call and returns its ids", async () => {
      const id = NoteId.create();
      vi.mocked(repository.deleteTree).mockResolvedValue([id.toString(), "c"]);

      const deleted = await service.deleteNote(
        id.toString(),
        editorFor(createDto.authorId),
      );

      expect(deleted).toEqual([id.toString(), "c"]);
      expect(repository.deleteTree).toHaveBeenCalledTimes(1);
      expect(vi.mocked(repository.deleteTree).mock.calls[0][0].equals(id)).toBe(
        true,
      );
      expect(repository.softDelete).not.toHaveBeenCalled();
    });

    it("only deletes descendants the caller may edit", async () => {
      const playerId = UserId.fromString(createDto.authorId);
      vi.mocked(repository.deleteTree).mockResolvedValue(["x"]);

      await service.deleteNote(
        NoteId.create().toString(),
        editorFor(playerId.toString()),
      );

      const shouldDelete = vi.mocked(repository.deleteTree).mock.calls[0][1];
      const own = Note.create({
        campaignId: createDto.campaignId,
        authorId: playerId,
        title: "Day 1",
      });
      // Filed by the Storyteller, PRIVATE: the player can't edit it.
      const secret = Note.create({
        campaignId: createDto.campaignId,
        authorId: UserId.create(),
        title: "What they don't know",
        visibility: NoteVisibility.PRIVATE,
      });
      expect(shouldDelete(own)).toBe(true);
      expect(shouldDelete(secret)).toBe(false);
    });
  });

  describe("getNote", () => {
    it("throws NotFoundError when the note does not exist", async () => {
      vi.mocked(repository.findById).mockResolvedValue(null);

      await expect(service.getNote("missing")).rejects.toThrow(NotFoundError);
    });

    it("returns the note when found", async () => {
      const note = Note.create({
        campaignId: createDto.campaignId,
        authorId: UserId.fromString(createDto.authorId),
        title: createDto.title,
      });
      vi.mocked(repository.findById).mockResolvedValue(note);

      await expect(service.getNote(note.Id.toString())).resolves.toBe(note);
    });
  });

  describe("listVisibleNotes / listVisibleRoots", () => {
    const viewer = { userId: UserId.create(), role: "PLAYER" as const };

    it("asks the repository for a visibility-filtered page", async () => {
      const notes = [
        Note.create({
          campaignId: createDto.campaignId,
          authorId: UserId.fromString(createDto.authorId),
          title: createDto.title,
        }),
      ];
      vi.mocked(repository.findVisiblePage).mockResolvedValue(notes);

      await expect(
        service.listVisibleNotes("campaign-1", viewer, {
          afterId: "n-1",
          limit: 10,
        }),
      ).resolves.toBe(notes);
      expect(repository.findVisiblePage).toHaveBeenCalledWith({
        campaignId: "campaign-1",
        viewer,
        afterId: "n-1",
        limit: 10,
      });
    });

    it("restricts roots to parentless notes", async () => {
      await service.listVisibleRoots("campaign-1", viewer, { limit: 5 });

      expect(repository.findVisiblePage).toHaveBeenCalledWith({
        campaignId: "campaign-1",
        viewer,
        rootsOnly: true,
        limit: 5,
      });
    });
  });

  describe("link syncing", () => {
    it("resolves [[Label]] links against an Entity by name and persists them", async () => {
      const entity = Entity.create({
        campaignId: createDto.campaignId,
        type: "npc",
        category: EntityCategory.CHARACTER,
        name: "Gruk the Orc",
        visibility: EntityVisibility.PUBLIC,
      });
      vi.mocked(entityRepository.findByName).mockResolvedValue(entity);

      const note = await service.createNote({
        ...createDto,
        content: "Met [[Gruk the Orc]] at the tavern.",
      });

      expect(entityRepository.findByName).toHaveBeenCalledWith(
        createDto.campaignId,
        "Gruk the Orc",
      );
      expect(repository.createWithLinks).toHaveBeenCalledWith(note, [
        expect.objectContaining({ TargetEntityId: entity.Id.toString() }),
      ]);
    });

    it("falls back to a Note title match when no Entity matches", async () => {
      const targetNote = Note.create({
        campaignId: createDto.campaignId,
        authorId: UserId.fromString(createDto.authorId),
        title: "Session 0",
      });
      vi.mocked(repository.findByTitle).mockResolvedValue([targetNote]);

      const note = await service.createNote({
        ...createDto,
        content: "See [[Session 0]] recap.",
      });

      expect(repository.createWithLinks).toHaveBeenCalledWith(note, [
        expect.objectContaining({ TargetNoteId: targetNote.Id.toString() }),
      ]);
    });

    it("drops unresolvable links instead of persisting them", async () => {
      const note = await service.createNote({
        ...createDto,
        content: "Refers to [[Nobody Known]].",
      });

      expect(repository.createWithLinks).toHaveBeenCalledWith(note, []);
    });

    it("resolves explicit [[Label|entity:<id>]] links within the same campaign only", async () => {
      const entity = Entity.create({
        campaignId: createDto.campaignId,
        type: "npc",
        category: EntityCategory.CHARACTER,
        name: "Gruk the Orc",
        visibility: EntityVisibility.PUBLIC,
      });
      vi.mocked(entityRepository.findById).mockResolvedValue(entity);

      const note = await service.createNote({
        ...createDto,
        content: `[[Gruk|entity:${entity.Id.toString()}]]`,
      });

      expect(repository.createWithLinks).toHaveBeenCalledWith(note, [
        expect.objectContaining({ TargetEntityId: entity.Id.toString() }),
      ]);
    });

    it("does not touch link rows when only the title or visibility changes", async () => {
      const existing = Note.create({
        campaignId: createDto.campaignId,
        authorId: UserId.fromString(createDto.authorId),
        title: createDto.title,
        content: "Mentions [[Gruk the Orc]].",
      });
      vi.mocked(repository.findById).mockResolvedValue(existing);

      await service.updateNote({
        id: existing.Id.toString(),
        title: "Renamed",
        content: "Mentions [[Gruk the Orc]].",
      });

      // null = leave the rows alone; a stale body must not overwrite the links
      // a concurrent content save wrote.
      expect(repository.updateWithLinks).toHaveBeenCalledWith(existing, null);
      expect(entityRepository.findByName).not.toHaveBeenCalled();
    });

    it("refuses a save made against a copy older than the stored note", async () => {
      const existing = Note.create({
        campaignId: createDto.campaignId,
        authorId: UserId.fromString(createDto.authorId),
        title: createDto.title,
      });
      vi.mocked(repository.findById).mockResolvedValue(existing);

      await expect(
        service.updateNote({
          id: existing.Id.toString(),
          title: "Mine",
          expectedUpdatedAt: new Date(
            existing.UpdatedAt.getTime() - 1000,
          ).toISOString(),
        }),
      ).rejects.toThrow("changed since you opened it");
      expect(repository.updateWithLinks).not.toHaveBeenCalled();
    });

    it("passes a matching expectedUpdatedAt down so the write stays conditional", async () => {
      const existing = Note.create({
        campaignId: createDto.campaignId,
        authorId: UserId.fromString(createDto.authorId),
        title: createDto.title,
      });
      vi.mocked(repository.findById).mockResolvedValue(existing);
      const seen = existing.UpdatedAt.toISOString();

      await service.updateNote({
        id: existing.Id.toString(),
        title: "Mine",
        expectedUpdatedAt: seen,
      });

      expect(repository.updateWithLinks).toHaveBeenCalledWith(existing, null, {
        expectedUpdatedAt: new Date(seen),
      });
    });

    it("rejects an unparseable expectedUpdatedAt", async () => {
      const existing = Note.create({
        campaignId: createDto.campaignId,
        authorId: UserId.fromString(createDto.authorId),
        title: createDto.title,
      });
      vi.mocked(repository.findById).mockResolvedValue(existing);

      await expect(
        service.updateNote({
          id: existing.Id.toString(),
          title: "Mine",
          expectedUpdatedAt: "not a date",
        }),
      ).rejects.toThrow(ValidationError);
    });

    it("pins a resolved name-only link to its id so a rename can't split it", async () => {
      const entity = Entity.create({
        campaignId: createDto.campaignId,
        type: "npc",
        category: EntityCategory.CHARACTER,
        name: "Gruk",
        visibility: EntityVisibility.PUBLIC,
      });
      vi.mocked(entityRepository.findByName).mockImplementation(
        async (_campaignId, name) => (name === "Gruk" ? entity : null),
      );

      const note = await service.createNote({
        ...createDto,
        content: "Met [[Gruk]] and [[Nobody]].",
      });

      expect(note.Content).toBe(
        `Met [[Gruk|entity:${entity.Id.toString()}]] and [[Nobody]].`,
      );
      expect(repository.createWithLinks).toHaveBeenCalledWith(note, [
        expect.objectContaining({ TargetEntityId: entity.Id.toString() }),
      ]);
    });

    describe("pinning a name to a record not every reader can see", () => {
      async function writeAsStoryteller(visibility: NoteVisibility) {
        vi.mocked(
          campaignMemberRepository.findByCampaignAndUser,
        ).mockResolvedValue(
          CampaignMember.create({
            campaignId: createDto.campaignId,
            userId: UserId.fromString(createDto.authorId),
            role: "STORYTELLER",
          }),
        );
        const hidden = Entity.create({
          campaignId: createDto.campaignId,
          type: "npc",
          category: EntityCategory.CHARACTER,
          name: "The Stranger",
          visibility: EntityVisibility.STORYTELLER,
        });
        vi.mocked(entityRepository.findByName).mockImplementation(
          async (_campaignId, name) =>
            name === "The Stranger" ? hidden : null,
        );
        const note = await service.createNote({
          ...createDto,
          visibility,
          content: "Watch [[The Stranger]].",
        });
        return { note, hidden };
      }

      it("leaves the label unpinned in a SHARED note, keeping the link row", async () => {
        const { note, hidden } = await writeAsStoryteller(
          NoteVisibility.SHARED,
        );

        // Pinned, the hidden NPC's id would sit in content every Player reads.
        expect(note.Content).toBe("Watch [[The Stranger]].");
        expect(repository.createWithLinks).toHaveBeenCalledWith(note, [
          expect.objectContaining({ TargetEntityId: hidden.Id.toString() }),
        ]);
      });

      it("pins it in a PRIVATE note, whose readers can all see the target", async () => {
        const { note, hidden } = await writeAsStoryteller(
          NoteVisibility.PRIVATE,
        );

        expect(note.Content).toBe(
          `Watch [[The Stranger|entity:${hidden.Id.toString()}]].`,
        );
      });
    });

    it("never links a note to itself", async () => {
      const existing = Note.create({
        campaignId: createDto.campaignId,
        authorId: UserId.fromString(createDto.authorId),
        title: "Diary",
      });
      vi.mocked(repository.findById).mockResolvedValue(existing);
      vi.mocked(entityRepository.findByName).mockResolvedValue(null);
      vi.mocked(repository.findByTitle).mockResolvedValue([existing]);

      const updated = await service.updateNote({
        id: existing.Id.toString(),
        content: "See [[Diary]].",
      });

      expect(updated.Content).toBe("See [[Diary]].");
      expect(repository.updateWithLinks).toHaveBeenCalledWith(existing, []);
    });

    it("re-syncs links on updateNote", async () => {
      const existing = Note.create({
        campaignId: createDto.campaignId,
        authorId: UserId.fromString(createDto.authorId),
        title: createDto.title,
      });
      vi.mocked(repository.findById).mockResolvedValue(existing);
      const entity = Entity.create({
        campaignId: createDto.campaignId,
        type: "npc",
        category: EntityCategory.CHARACTER,
        name: "Gruk the Orc",
        visibility: EntityVisibility.PUBLIC,
      });
      vi.mocked(entityRepository.findByName).mockResolvedValue(entity);

      await service.updateNote({
        id: existing.Id.toString(),
        content: "Now mentions [[Gruk the Orc]].",
      });

      expect(repository.updateWithLinks).toHaveBeenCalledWith(existing, [
        expect.objectContaining({ TargetEntityId: entity.Id.toString() }),
      ]);
    });
  });

  describe("pins the note's audience may not see", () => {
    let hidden: Entity;
    let visible: Entity;

    beforeEach(() => {
      vi.mocked(
        campaignMemberRepository.findByCampaignAndUser,
      ).mockResolvedValue(
        CampaignMember.create({
          campaignId: createDto.campaignId,
          userId: UserId.fromString(createDto.authorId),
          role: "STORYTELLER",
        }),
      );
      hidden = Entity.create({
        campaignId: createDto.campaignId,
        type: "npc",
        category: EntityCategory.CHARACTER,
        name: "The Stranger",
        visibility: EntityVisibility.STORYTELLER,
      });
      visible = Entity.create({
        campaignId: createDto.campaignId,
        type: "npc",
        category: EntityCategory.CHARACTER,
        name: "Gruk",
        visibility: EntityVisibility.PUBLIC,
      });
      vi.mocked(entityRepository.findById).mockImplementation(async (id) =>
        id.toString() === hidden.Id.toString()
          ? hidden
          : id.toString() === visible.Id.toString()
            ? visible
            : null,
      );
    });

    function privateNoteWithPins() {
      return Note.create({
        campaignId: createDto.campaignId,
        authorId: UserId.fromString(createDto.authorId),
        title: createDto.title,
        visibility: NoteVisibility.PRIVATE,
        content: `Watch [[The Stranger|entity:${hidden.Id.toString()}]] and [[Gruk|entity:${visible.Id.toString()}]].`,
      });
    }

    it("unpins them when a visibility-only update widens a PRIVATE note to SHARED", async () => {
      const existing = privateNoteWithPins();
      const readStamp = existing.UpdatedAt;
      vi.mocked(repository.findById).mockResolvedValue(existing);

      const updated = await service.updateNote({
        id: existing.Id.toString(),
        visibility: NoteVisibility.SHARED,
      });

      expect(updated.Visibility).toBe(NoteVisibility.SHARED);
      expect(updated.Content).toBe(
        `Watch [[The Stranger]] and [[Gruk|entity:${visible.Id.toString()}]].`,
      );
      // Content this request never sent is held to the copy it came from,
      // and the link rows are left alone.
      expect(repository.updateWithLinks).toHaveBeenCalledWith(existing, null, {
        expectedUpdatedAt: readStamp,
      });
    });

    it("unpins them when the note is widened to TARGETED", async () => {
      const recipient = UserId.create();
      vi.mocked(
        campaignMemberRepository.findByCampaignAndUsers,
      ).mockResolvedValue([
        CampaignMember.create({
          campaignId: createDto.campaignId,
          userId: recipient,
          role: "PLAYER",
        }),
      ]);
      const existing = privateNoteWithPins();
      vi.mocked(repository.findById).mockResolvedValue(existing);

      const updated = await service.updateNote({
        id: existing.Id.toString(),
        visibility: NoteVisibility.TARGETED,
        recipientIds: [recipient.toString()],
      });

      expect(updated.Content).not.toContain(hidden.Id.toString());
      expect(updated.Content).toContain(visible.Id.toString());
    });

    it("leaves the pins alone when the note stays PRIVATE", async () => {
      const existing = privateNoteWithPins();
      const content = existing.Content;
      vi.mocked(repository.findById).mockResolvedValue(existing);

      const updated = await service.updateNote({
        id: existing.Id.toString(),
        title: "Renamed",
      });

      expect(updated.Content).toBe(content);
      expect(repository.updateWithLinks).toHaveBeenCalledWith(existing, null);
    });

    it("retries the widening when a concurrent save beat its conditional write", async () => {
      const existing = privateNoteWithPins();
      vi.mocked(repository.findById).mockResolvedValue(existing);
      vi.mocked(repository.updateWithLinks)
        .mockRejectedValueOnce(new ValidationError(NOTE_CHANGED_MESSAGE))
        .mockResolvedValue(undefined);

      const updated = await service.updateNote({
        id: existing.Id.toString(),
        visibility: NoteVisibility.SHARED,
      });

      expect(updated.Content).not.toContain(hidden.Id.toString());
      expect(repository.updateWithLinks).toHaveBeenCalledTimes(2);
    });

    it("does not retry a conflict on the editor's own expectedUpdatedAt", async () => {
      const existing = privateNoteWithPins();
      vi.mocked(repository.findById).mockResolvedValue(existing);
      vi.mocked(repository.updateWithLinks).mockRejectedValue(
        new ValidationError(NOTE_CHANGED_MESSAGE),
      );

      await expect(
        service.updateNote({
          id: existing.Id.toString(),
          visibility: NoteVisibility.SHARED,
          expectedUpdatedAt: existing.UpdatedAt.toISOString(),
        }),
      ).rejects.toThrow("changed since you opened it");
      expect(repository.updateWithLinks).toHaveBeenCalledTimes(1);
    });

    it("unpins a hidden pin the author wrote into a SHARED note's content", async () => {
      const note = await service.createNote({
        ...createDto,
        content: `See [[Stranger|entity:${hidden.Id.toString()}]] and [[Gruk|entity:${visible.Id.toString()}]].`,
      });

      expect(note.Content).toBe(
        `See [[Stranger]] and [[Gruk|entity:${visible.Id.toString()}]].`,
      );
      // The row still records the link; reads filter it per viewer.
      expect(repository.createWithLinks).toHaveBeenCalledWith(note, [
        expect.objectContaining({ TargetEntityId: hidden.Id.toString() }),
        expect.objectContaining({ TargetEntityId: visible.Id.toString() }),
      ]);
    });

    it("unpins a pin the parser skips, whose id is still in the text", async () => {
      const note = await service.createNote({
        ...createDto,
        content: `x [[ |entity:${hidden.Id.toString()}]]`,
      });

      expect(note.Content).toBe("x [[ ]]");
    });

    it("cleans up after a content save that raced a widening", async () => {
      const existing = privateNoteWithPins();
      vi.mocked(repository.findById).mockResolvedValue(existing);
      vi.mocked(entityRepository.findByName).mockImplementation(
        async (_campaignId, name) => (name === "The Stranger" ? hidden : null),
      );
      // The content save is decided against PRIVATE; a widening commits
      // before the re-read.
      vi.mocked(repository.updateWithLinks).mockImplementationOnce(async () => {
        existing.changeVisibility(NoteVisibility.SHARED);
      });

      const updated = await service.updateNote({
        id: existing.Id.toString(),
        content: "Now watch [[The Stranger]].",
      });

      expect(updated.Visibility).toBe(NoteVisibility.SHARED);
      expect(updated.Content).toBe("Now watch [[The Stranger]].");
      expect(repository.updateWithLinks).toHaveBeenCalledTimes(2);
      expect(vi.mocked(repository.updateWithLinks).mock.calls[1]![2]).toEqual({
        expectedUpdatedAt: expect.any(Date),
      });
    });

    describe("when a linked target later narrows", () => {
      function sharedNoteWithPins() {
        return Note.create({
          campaignId: createDto.campaignId,
          authorId: UserId.fromString(createDto.authorId),
          title: "Party notes",
          visibility: NoteVisibility.SHARED,
          // Pinned while The Stranger was still PUBLIC.
          content: `Met [[The Stranger|entity:${hidden.Id.toString()}]] and [[Gruk|entity:${visible.Id.toString()}]].`,
        });
      }

      it("unpins a hidden entity from every shared note linking it", async () => {
        const backlink = sharedNoteWithPins();
        vi.mocked(repository.findAudienceBacklinkIds).mockResolvedValue([
          backlink.Id.toString(),
        ]);
        vi.mocked(repository.findById).mockResolvedValue(backlink);

        const rewritten = await service.reconcileBacklinkPins(
          createDto.campaignId,
          { entityId: hidden.Id.toString() },
        );

        expect(repository.findAudienceBacklinkIds).toHaveBeenCalledWith({
          campaignId: createDto.campaignId,
          target: { entityId: hidden.Id.toString() },
          afterId: undefined,
          limit: 100,
        });
        expect(rewritten).toEqual([backlink.Id.toString()]);
        expect(backlink.Content).toBe(
          `Met [[The Stranger]] and [[Gruk|entity:${visible.Id.toString()}]].`,
        );
        expect(repository.updateWithLinks).toHaveBeenCalledWith(
          backlink,
          null,
          { expectedUpdatedAt: expect.any(Date) },
        );
      });

      it("leaves a note alone whose pins are all still readable by everyone", async () => {
        const backlink = Note.create({
          campaignId: createDto.campaignId,
          authorId: UserId.fromString(createDto.authorId),
          title: "Party notes",
          visibility: NoteVisibility.SHARED,
          content: `Met [[Gruk|entity:${visible.Id.toString()}]].`,
        });
        vi.mocked(repository.findAudienceBacklinkIds).mockResolvedValue([
          backlink.Id.toString(),
        ]);
        vi.mocked(repository.findById).mockResolvedValue(backlink);

        const rewritten = await service.reconcileBacklinkPins(
          createDto.campaignId,
          { entityId: visible.Id.toString() },
        );

        expect(rewritten).toEqual([]);
        expect(repository.updateWithLinks).not.toHaveBeenCalled();
      });

      it("pages through every backlinking note", async () => {
        const firstPage = Array.from({ length: 100 }, () =>
          NoteId.create().toString(),
        );
        vi.mocked(repository.findAudienceBacklinkIds)
          .mockResolvedValueOnce(firstPage)
          .mockResolvedValueOnce([]);
        vi.mocked(repository.findById).mockResolvedValue(null);

        await service.reconcileBacklinkPins(createDto.campaignId, {
          entityId: hidden.Id.toString(),
        });

        expect(repository.findAudienceBacklinkIds).toHaveBeenCalledTimes(2);
        expect(
          vi.mocked(repository.findAudienceBacklinkIds).mock.calls[1]![0],
        ).toMatchObject({ afterId: firstPage[99] });
      });

      it("reconciles backlinks when a note leaves SHARED", async () => {
        const existing = Note.create({
          campaignId: createDto.campaignId,
          authorId: UserId.fromString(createDto.authorId),
          title: "The secret",
          visibility: NoteVisibility.SHARED,
          content: "Nothing pinned here.",
        });
        vi.mocked(repository.findById).mockResolvedValue(existing);

        await service.updateNote({
          id: existing.Id.toString(),
          visibility: NoteVisibility.PRIVATE,
        });

        expect(repository.findAudienceBacklinkIds).toHaveBeenCalledWith(
          expect.objectContaining({
            target: { noteId: existing.Id.toString() },
          }),
        );
      });

      it("announces the notes it rewrote, and only those", async () => {
        const backlink = sharedNoteWithPins();
        vi.mocked(repository.findAudienceBacklinkIds).mockResolvedValue([
          backlink.Id.toString(),
        ]);
        vi.mocked(repository.findById).mockResolvedValue(backlink);

        await service.reconcileBacklinkPins(createDto.campaignId, {
          entityId: hidden.Id.toString(),
        });

        expect(onNotesRewritten).toHaveBeenCalledWith(createDto.campaignId, [
          backlink,
        ]);

        onNotesRewritten.mockClear();
        await service.reconcileBacklinkPins(createDto.campaignId, {
          entityId: hidden.Id.toString(),
        });
        expect(onNotesRewritten).not.toHaveBeenCalled();
      });

      it("stops after a bounded number of notes", async () => {
        const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
        vi.mocked(repository.findAudienceBacklinkIds).mockImplementation(
          async () =>
            Array.from({ length: 100 }, () => NoteId.create().toString()),
        );
        vi.mocked(repository.findById).mockResolvedValue(null);

        await service.reconcileBacklinkPins(createDto.campaignId, {
          entityId: hidden.Id.toString(),
        });

        expect(repository.findById).toHaveBeenCalledTimes(1000);
        expect(repository.findAudienceBacklinkIds).toHaveBeenCalledTimes(11);
        expect(warn).toHaveBeenCalled();
        warn.mockRestore();
      });

      it("keeps a note's save when unpinning it elsewhere fails", async () => {
        const error = vi.spyOn(console, "error").mockImplementation(() => {});
        const existing = Note.create({
          campaignId: createDto.campaignId,
          authorId: UserId.fromString(createDto.authorId),
          title: "The secret",
          visibility: NoteVisibility.SHARED,
          content: "Nothing pinned here.",
        });
        vi.mocked(repository.findById).mockResolvedValue(existing);
        vi.mocked(repository.findAudienceBacklinkIds).mockRejectedValue(
          new Error("db down"),
        );

        const updated = await service.updateNote({
          id: existing.Id.toString(),
          visibility: NoteVisibility.PRIVATE,
        });

        expect(updated.Visibility).toBe(NoteVisibility.PRIVATE);
        expect(error).toHaveBeenCalled();
        error.mockRestore();
      });

      it("does not scan backlinks when a note is widened", async () => {
        const existing = privateNoteWithPins();
        vi.mocked(repository.findById).mockResolvedValue(existing);

        await service.updateNote({
          id: existing.Id.toString(),
          visibility: NoteVisibility.SHARED,
        });

        expect(repository.findAudienceBacklinkIds).not.toHaveBeenCalled();
      });
    });
  });

  describe("listLinkedEntities", () => {
    it("hydrates NoteLink targets into Entities", async () => {
      const entity = Entity.create({
        campaignId: createDto.campaignId,
        type: "npc",
        category: EntityCategory.CHARACTER,
        name: "Gruk the Orc",
        visibility: EntityVisibility.PUBLIC,
      });
      const link = NoteLink.create({
        noteId: "note-1",
        targetEntityId: entity.Id.toString(),
      });
      vi.mocked(noteLinkRepository.findByNote).mockResolvedValue([link]);
      vi.mocked(entityRepository.findByIds).mockResolvedValue([entity]);

      await expect(service.listLinkedEntities("note-1")).resolves.toEqual([
        entity,
      ]);
    });
  });

  describe("listVisibleChildren / backlinks", () => {
    const viewer = { userId: UserId.create(), role: "PLAYER" as const };

    it("asks the repository for a visibility-filtered page of children", async () => {
      await service.listVisibleChildren("campaign-1", "note-1", viewer, {
        afterId: "n-1",
        limit: 10,
      });

      expect(repository.findVisiblePage).toHaveBeenCalledWith({
        campaignId: "campaign-1",
        viewer,
        parentNoteId: "note-1",
        afterId: "n-1",
        limit: 10,
      });
    });

    it("asks the repository for the notes linking to a note", async () => {
      await service.listNoteBacklinks("campaign-1", "note-1", viewer, {
        limit: 5,
      });

      expect(repository.findVisiblePage).toHaveBeenCalledWith({
        campaignId: "campaign-1",
        viewer,
        linksToNoteId: "note-1",
        limit: 5,
      });
    });

    it("asks the repository for the notes linking to an entity", async () => {
      const sourceNote = Note.create({
        campaignId: createDto.campaignId,
        authorId: UserId.fromString(createDto.authorId),
        title: createDto.title,
      });
      vi.mocked(repository.findVisiblePage).mockResolvedValue([sourceNote]);

      await expect(
        service.listEntityBacklinks("campaign-1", "entity-1", viewer, {
          limit: 5,
        }),
      ).resolves.toEqual([sourceNote]);
      expect(repository.findVisiblePage).toHaveBeenCalledWith({
        campaignId: "campaign-1",
        viewer,
        linksToEntityId: "entity-1",
        limit: 5,
      });
    });
  });

  describe("nesting", () => {
    it("creates a note under a parent in the same campaign", async () => {
      const parent = Note.create({
        campaignId: createDto.campaignId,
        authorId: UserId.fromString(createDto.authorId),
        title: "Session 12",
      });
      vi.mocked(repository.findById).mockResolvedValue(parent);

      const child = await service.createNote({
        ...createDto,
        title: "Scene 1",
        parentNoteId: parent.Id.toString(),
      });

      expect(child.ParentNoteId?.equals(parent.Id)).toBe(true);
    });

    it("checks the parent again under the tree lock before the insert", async () => {
      const parent = Note.create({
        campaignId: createDto.campaignId,
        authorId: UserId.fromString(createDto.authorId),
        title: "Session 12",
      });
      vi.mocked(repository.findById).mockResolvedValue(parent);

      await service.createNote({
        ...createDto,
        parentNoteId: parent.Id.toString(),
      });

      const options = vi.mocked(repository.createWithLinks).mock.calls[0][2];
      const gone = {
        findById: vi.fn().mockResolvedValue(null),
        findChildrenPage: vi.fn(),
      };
      await expect(options!.verifyTree!(gone)).rejects.toThrow(NotFoundError);
    });

    it("throws NotFoundError when the parent does not exist", async () => {
      vi.mocked(repository.findById).mockResolvedValue(null);

      await expect(
        service.createNote({ ...createDto, parentNoteId: "missing" }),
      ).rejects.toThrow(NotFoundError);
    });

    it("rejects a parent from a different campaign", async () => {
      const parent = Note.create({
        campaignId: "other-campaign",
        authorId: UserId.fromString(createDto.authorId),
        title: "Session 12",
      });
      vi.mocked(repository.findById).mockResolvedValue(parent);

      await expect(
        service.createNote({
          ...createDto,
          parentNoteId: parent.Id.toString(),
        }),
      ).rejects.toThrow("Parent note must be in the same campaign.");
    });

    it("moves a note under a new parent", async () => {
      const note = Note.create({
        campaignId: createDto.campaignId,
        authorId: UserId.fromString(createDto.authorId),
        title: "Scene 1",
      });
      const parent = Note.create({
        campaignId: createDto.campaignId,
        authorId: UserId.fromString(createDto.authorId),
        title: "Session 12",
      });
      vi.mocked(repository.findById).mockImplementation(async (id) => {
        if (id.equals(note.Id)) return note;
        if (id.equals(parent.Id)) return parent;
        return null;
      });

      const moved = await service.moveNote(
        note.Id.toString(),
        parent.Id.toString(),
      );

      expect(moved.ParentNoteId?.equals(parent.Id)).toBe(true);
      // Only the parent is written, under the campaign's note-tree lock.
      expect(repository.withMoveLock).toHaveBeenCalledWith(
        createDto.campaignId,
        expect.any(Function),
      );
      expect(setParent).toHaveBeenCalledWith(note.Id, parent.Id);
      expect(repository.update).not.toHaveBeenCalled();
    });

    it("detaches a note to root when moved to a null parent", async () => {
      const parentId = NoteId.create();
      const note = Note.create({
        campaignId: createDto.campaignId,
        authorId: UserId.fromString(createDto.authorId),
        title: "Scene 1",
        parentNoteId: parentId,
      });
      vi.mocked(repository.findById).mockResolvedValue(note);

      const moved = await service.moveNote(note.Id.toString(), null);

      expect(moved.ParentNoteId).toBeNull();
    });

    it("rejects moving a note under itself or its own descendant (cycle)", async () => {
      const grandparent = Note.create({
        campaignId: createDto.campaignId,
        authorId: UserId.fromString(createDto.authorId),
        title: "Grandparent",
      });
      const parent = Note.create({
        campaignId: createDto.campaignId,
        authorId: UserId.fromString(createDto.authorId),
        title: "Parent",
        parentNoteId: grandparent.Id,
      });
      const child = Note.create({
        campaignId: createDto.campaignId,
        authorId: UserId.fromString(createDto.authorId),
        title: "Child",
        parentNoteId: parent.Id,
      });
      vi.mocked(repository.findById).mockImplementation(async (id) => {
        if (id.equals(grandparent.Id)) return grandparent;
        if (id.equals(parent.Id)) return parent;
        if (id.equals(child.Id)) return child;
        return null;
      });

      // Moving "grandparent" under its own descendant "child" would create a cycle.
      await expect(
        service.moveNote(grandparent.Id.toString(), child.Id.toString()),
      ).rejects.toThrow("Moving this note would create a cycle.");
    });

    it("rejects nesting deeper than the max depth", async () => {
      const authorId = UserId.fromString(createDto.authorId);
      let current = Note.create({
        campaignId: createDto.campaignId,
        authorId,
        title: "Level 1",
      });
      const notesById = new Map([[current.Id.toString(), current]]);

      for (let level = 2; level <= 5; level++) {
        current = Note.create({
          campaignId: createDto.campaignId,
          authorId,
          title: `Level ${level}`,
          parentNoteId: current.Id,
        });
        notesById.set(current.Id.toString(), current);
      }

      const deepestParent = current;
      const newNote = Note.create({
        campaignId: createDto.campaignId,
        authorId,
        title: "Too deep",
      });
      notesById.set(newNote.Id.toString(), newNote);

      vi.mocked(repository.findById).mockImplementation(
        async (id) => notesById.get(id.toString()) ?? null,
      );

      await expect(
        service.moveNote(newNote.Id.toString(), deepestParent.Id.toString()),
      ).rejects.toThrow("Notes cannot be nested more than 5 levels deep.");
    });

    it("counts the moved note's own descendants toward the depth cap", async () => {
      const authorId = UserId.fromString(createDto.authorId);
      const make = (title: string, parent?: Note) =>
        Note.create({
          campaignId: createDto.campaignId,
          authorId,
          title,
          parentNoteId: parent?.Id,
        });
      // A > B > C (C at level 3) and a separate W > X > Y.
      const a = make("A");
      const b = make("B", a);
      const c = make("C", b);
      const w = make("W");
      const x = make("X", w);
      const y = make("Y", x);
      const all = [a, b, c, w, x, y];

      vi.mocked(repository.findById).mockImplementation(
        async (id) => all.find((n) => n.Id.equals(id)) ?? null,
      );
      vi.mocked(repository.findChildrenPage).mockImplementation(
        async (noteId) =>
          all.filter((n) => n.ParentNoteId?.toString() === noteId),
      );

      // W alone would land at level 4, but Y would reach level 6.
      await expect(
        service.moveNote(w.Id.toString(), c.Id.toString()),
      ).rejects.toThrow("Notes cannot be nested more than 5 levels deep.");
      expect(setParent).not.toHaveBeenCalled();

      // One level shallower fits exactly: Y lands at level 5.
      await service.moveNote(w.Id.toString(), b.Id.toString());
      expect(w.ParentNoteId?.toString()).toBe(b.Id.toString());
    });
  });
});
