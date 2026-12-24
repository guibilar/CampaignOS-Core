import { describe, expect, it, vi } from "vitest";
import {
  Entity,
  EntityCategory,
  EntityRepository,
  EntityVisibility,
  Note,
  NoteRepository,
  NoteVisibility,
  UserId,
} from "@campaignos/domain";
import { NoteLinkResolver } from "./NoteLinkResolver";

function makeEntityRepository(): EntityRepository {
  return {
    findById: vi.fn().mockResolvedValue(null),
    findByCampaign: vi.fn(),
    existsByName: vi.fn(),
    findByName: vi.fn().mockResolvedValue(null),
    create: vi.fn(),
    update: vi.fn(),
  };
}

function makeNoteRepository(): NoteRepository {
  return {
    findById: vi.fn().mockResolvedValue(null),
    findVisiblePage: vi.fn().mockResolvedValue([]),
    findByTitle: vi.fn().mockResolvedValue([]),
    findChildrenPage: vi.fn().mockResolvedValue([]),
    create: vi.fn(),
    update: vi.fn(),
    createWithLinks: vi.fn(),
    updateWithLinks: vi.fn(),
  };
}

const campaignId = "campaign-1";
const authorId = UserId.fromString("11111111-2222-3333-4444-555555555555");
const storyteller = { userId: authorId, role: "STORYTELLER" as const };
const player = { userId: authorId, role: "PLAYER" as const };

describe("NoteLinkResolver", () => {
  it("resolves a plain label to an Entity by name", async () => {
    const entityRepository = makeEntityRepository();
    const noteRepository = makeNoteRepository();
    const entity = Entity.create({
      campaignId,
      type: "npc",
      category: EntityCategory.CHARACTER,
      name: "Gruk the Orc",
      visibility: EntityVisibility.PUBLIC,
    });
    vi.mocked(entityRepository.findByName).mockResolvedValue(entity);

    const resolver = new NoteLinkResolver(entityRepository, noteRepository);
    const resolved = await resolver.resolve(
      campaignId,
      [{ label: "Gruk the Orc" }],
      storyteller,
    );

    expect(resolved).toEqual([{ targetEntityId: entity.Id.toString() }]);
  });

  it("falls back to a Note title when no Entity matches", async () => {
    const entityRepository = makeEntityRepository();
    const noteRepository = makeNoteRepository();
    const note = Note.create({
      campaignId,
      authorId: UserId.create(),
      title: "Session 0",
    });
    vi.mocked(noteRepository.findByTitle).mockResolvedValue([note]);

    const resolver = new NoteLinkResolver(entityRepository, noteRepository);
    const resolved = await resolver.resolve(
      campaignId,
      [{ label: "Session 0" }],
      storyteller,
    );

    expect(resolved).toEqual([{ targetNoteId: note.Id.toString() }]);
  });

  it("drops a label matching more than one Note title", async () => {
    const entityRepository = makeEntityRepository();
    const noteRepository = makeNoteRepository();
    const noteA = Note.create({
      campaignId,
      authorId: UserId.create(),
      title: "Session 0",
    });
    const noteB = Note.create({
      campaignId,
      authorId: UserId.create(),
      title: "Session 0",
    });
    vi.mocked(noteRepository.findByTitle).mockResolvedValue([noteA, noteB]);

    const resolver = new NoteLinkResolver(entityRepository, noteRepository);
    const resolved = await resolver.resolve(
      campaignId,
      [{ label: "Session 0" }],
      storyteller,
    );

    expect(resolved).toEqual([]);
  });

  it("drops an unresolvable label", async () => {
    const entityRepository = makeEntityRepository();
    const noteRepository = makeNoteRepository();

    const resolver = new NoteLinkResolver(entityRepository, noteRepository);
    const resolved = await resolver.resolve(
      campaignId,
      [{ label: "Nobody Known" }],
      storyteller,
    );

    expect(resolved).toEqual([]);
  });

  it("resolves an explicit entity id only within the same campaign", async () => {
    const entityRepository = makeEntityRepository();
    const noteRepository = makeNoteRepository();
    const entity = Entity.create({
      campaignId: "other-campaign",
      type: "npc",
      category: EntityCategory.CHARACTER,
      name: "Gruk the Orc",
      visibility: EntityVisibility.PUBLIC,
    });
    vi.mocked(entityRepository.findById).mockResolvedValue(entity);

    const resolver = new NoteLinkResolver(entityRepository, noteRepository);
    const resolved = await resolver.resolve(
      campaignId,
      [
        {
          label: "Gruk",
          explicitTargetType: "entity",
          explicitTargetId: entity.Id.toString(),
        },
      ],
      storyteller,
    );

    expect(resolved).toEqual([]);
  });

  it("deduplicates links that resolve to the same target", async () => {
    const entityRepository = makeEntityRepository();
    const noteRepository = makeNoteRepository();
    const entity = Entity.create({
      campaignId,
      type: "npc",
      category: EntityCategory.CHARACTER,
      name: "Gruk the Orc",
      visibility: EntityVisibility.PUBLIC,
    });
    vi.mocked(entityRepository.findByName).mockResolvedValue(entity);

    const resolver = new NoteLinkResolver(entityRepository, noteRepository);
    const resolved = await resolver.resolve(
      campaignId,
      [{ label: "Gruk the Orc" }, { label: "Gruk the Orc" }],
      storyteller,
    );

    expect(resolved).toEqual([{ targetEntityId: entity.Id.toString() }]);
  });

  it("hits the repository only once for repeated identical links", async () => {
    const entityRepository = makeEntityRepository();
    const noteRepository = makeNoteRepository();
    const entity = Entity.create({
      campaignId,
      type: "npc",
      category: EntityCategory.CHARACTER,
      name: "Gruk the Orc",
      visibility: EntityVisibility.PUBLIC,
    });
    vi.mocked(entityRepository.findByName).mockResolvedValue(entity);

    const resolver = new NoteLinkResolver(entityRepository, noteRepository);
    await resolver.resolve(
      campaignId,
      Array.from({ length: 50 }, () => ({ label: "Gruk the Orc" })),
      storyteller,
    );

    // Deduped before resolution: one lookup, not fifty.
    expect(entityRepository.findByName).toHaveBeenCalledTimes(1);
  });

  it("resolves distinct links concurrently rather than serially", async () => {
    const entityRepository = makeEntityRepository();
    const noteRepository = makeNoteRepository();

    let inFlight = 0;
    let maxInFlight = 0;
    vi.mocked(entityRepository.findByName).mockImplementation(async () => {
      inFlight++;
      maxInFlight = Math.max(maxInFlight, inFlight);
      await new Promise((resolve) => setTimeout(resolve, 5));
      inFlight--;
      return null;
    });

    const resolver = new NoteLinkResolver(entityRepository, noteRepository);
    await resolver.resolve(
      campaignId,
      [{ label: "A" }, { label: "B" }, { label: "C" }],
      storyteller,
    );

    // If resolution were serial, maxInFlight would be 1.
    expect(maxInFlight).toBeGreaterThan(1);
  });

  it("does not resolve a name to an entity the author cannot see", async () => {
    const entityRepository = makeEntityRepository();
    const noteRepository = makeNoteRepository();
    const hidden = Entity.create({
      campaignId,
      type: "npc",
      category: EntityCategory.CHARACTER,
      name: "Mr. Curwen",
      visibility: EntityVisibility.STORYTELLER,
    });
    const decoy = Note.create({
      campaignId,
      authorId,
      title: "Mr. Curwen",
    });
    vi.mocked(entityRepository.findByName).mockResolvedValue(hidden);
    vi.mocked(noteRepository.findByTitle).mockResolvedValue([decoy]);

    const resolver = new NoteLinkResolver(entityRepository, noteRepository);

    // Exactly what it would resolve to if no such NPC existed — the
    // Player's own note — so the result says nothing about the NPC.
    expect(
      await resolver.resolve(campaignId, [{ label: "Mr. Curwen" }], player),
    ).toEqual([{ targetNoteId: decoy.Id.toString() }]);
    expect(
      await resolver.resolve(
        campaignId,
        [{ label: "Mr. Curwen" }],
        storyteller,
      ),
    ).toEqual([{ targetEntityId: hidden.Id.toString() }]);
  });

  it("ignores notes the author cannot see when counting title matches", async () => {
    const entityRepository = makeEntityRepository();
    const noteRepository = makeNoteRepository();
    const mine = Note.create({ campaignId, authorId, title: "Clues" });
    const someoneElsesPrivate = Note.create({
      campaignId,
      authorId: UserId.fromString("99999999-2222-3333-4444-555555555555"),
      title: "Clues",
      visibility: NoteVisibility.PRIVATE,
    });
    vi.mocked(noteRepository.findByTitle).mockResolvedValue([
      mine,
      someoneElsesPrivate,
    ]);

    const resolver = new NoteLinkResolver(entityRepository, noteRepository);

    expect(
      await resolver.resolve(campaignId, [{ label: "Clues" }], player),
    ).toEqual([{ targetNoteId: mine.Id.toString() }]);
  });

  it("does not resolve an explicit entity id the author cannot see", async () => {
    const entityRepository = makeEntityRepository();
    const noteRepository = makeNoteRepository();
    const hidden = Entity.create({
      campaignId,
      type: "npc",
      category: EntityCategory.CHARACTER,
      name: "Mr. Curwen",
      visibility: EntityVisibility.STORYTELLER,
    });
    vi.mocked(entityRepository.findById).mockResolvedValue(hidden);

    const resolver = new NoteLinkResolver(entityRepository, noteRepository);
    const link = {
      label: "x",
      explicitTargetType: "entity" as const,
      explicitTargetId: hidden.Id.toString(),
    };

    expect(await resolver.resolve(campaignId, [link], player)).toEqual([]);
    expect(await resolver.resolve(campaignId, [link], storyteller)).toEqual([
      { targetEntityId: hidden.Id.toString() },
    ]);
  });

  it("does not resolve an explicit note id the author cannot see", async () => {
    const entityRepository = makeEntityRepository();
    const noteRepository = makeNoteRepository();
    const someoneElsesPrivate = Note.create({
      campaignId,
      authorId: UserId.fromString("99999999-2222-3333-4444-555555555555"),
      title: "Plot",
      visibility: NoteVisibility.PRIVATE,
    });
    vi.mocked(noteRepository.findById).mockResolvedValue(someoneElsesPrivate);

    const resolver = new NoteLinkResolver(entityRepository, noteRepository);
    const link = {
      label: "x",
      explicitTargetType: "note" as const,
      explicitTargetId: someoneElsesPrivate.Id.toString(),
    };

    expect(await resolver.resolve(campaignId, [link], player)).toEqual([]);
    expect(await resolver.resolve(campaignId, [link], storyteller)).toEqual([
      { targetNoteId: someoneElsesPrivate.Id.toString() },
    ]);
  });
});
