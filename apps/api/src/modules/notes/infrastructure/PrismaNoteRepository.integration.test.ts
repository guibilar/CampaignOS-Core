import { afterEach, describe, expect, it } from "vitest";
import { randomUUID } from "node:crypto";
import {
  Note,
  NoteId,
  NoteLink,
  NotePageCursor,
  NotFoundError,
  ValidationError,
  NoteVisibility,
  User,
  UserId,
} from "@campaignos/domain";
import { encryptEmail, hashEmailForLookup, prisma } from "@campaignos/database";
import { PrismaNoteRepository } from "./PrismaNoteRepository";

const repository = new PrismaNoteRepository();
const createdCampaignIds: string[] = [];
const createdUserIds: string[] = [];

function uniqueTitle(): string {
  return `test-note-${randomUUID()}`;
}

async function createCampaign(): Promise<string> {
  const campaign = await prisma.campaign.create({
    data: { id: randomUUID(), name: `test-campaign-${randomUUID()}` },
  });
  createdCampaignIds.push(campaign.id);
  return campaign.id;
}

async function createUser(): Promise<string> {
  const rawEmail = `test-${randomUUID()}@example.com`;
  const user = await prisma.user.create({
    data: {
      id: randomUUID(),
      email: encryptEmail(rawEmail),
      emailHash: hashEmailForLookup(rawEmail),
      password: "hashed-password-placeholder",
      campaignOsNumber: User.generateCampaignOsNumber(),
      displayName: "test-user",
    },
  });
  createdUserIds.push(user.id);
  return user.id;
}

afterEach(async () => {
  if (createdCampaignIds.length > 0) {
    await prisma.campaign.deleteMany({
      where: { id: { in: createdCampaignIds } },
    });
    createdCampaignIds.length = 0;
  }
  if (createdUserIds.length > 0) {
    await prisma.user.deleteMany({ where: { id: { in: createdUserIds } } });
    createdUserIds.length = 0;
  }
});

describe("PrismaNoteRepository", () => {
  it("creates a note and finds it by id", async () => {
    const campaignId = await createCampaign();
    const authorId = await createUser();
    const note = Note.create({
      campaignId,
      authorId: UserId.fromString(authorId),
      title: uniqueTitle(),
      content: "Some content",
    });

    await repository.create(note);
    const found = await repository.findById(note.Id);

    expect(found).not.toBeNull();
    expect(found?.Id.equals(note.Id)).toBe(true);
    expect(found?.CampaignId).toBe(campaignId);
    expect(found?.AuthorId.toString()).toBe(authorId);
    expect(found?.Content).toBe("Some content");
  });

  it("returns null when the note does not exist", async () => {
    const found = await repository.findById(NoteId.create());

    expect(found).toBeNull();
  });

  it("returns null for a soft-deleted note", async () => {
    const campaignId = await createCampaign();
    const authorId = await createUser();
    const note = Note.create({
      campaignId,
      authorId: UserId.fromString(authorId),
      title: uniqueTitle(),
    });
    await repository.create(note);
    note.delete();
    await repository.softDelete(note);

    const found = await repository.findById(note.Id);

    expect(found).toBeNull();
  });

  it("lists notes for a campaign, excluding soft-deleted ones", async () => {
    const campaignId = await createCampaign();
    const authorId = await createUser();
    const kept = Note.create({
      campaignId,
      authorId: UserId.fromString(authorId),
      title: uniqueTitle(),
    });
    const deleted = Note.create({
      campaignId,
      authorId: UserId.fromString(authorId),
      title: uniqueTitle(),
    });
    deleted.delete();
    await repository.create(kept);
    await repository.create(deleted);

    const notes = await repository.findVisiblePage({
      campaignId,
      viewer: { userId: UserId.fromString(authorId), role: "STORYTELLER" },
      limit: 500,
    });

    expect(notes.some((n) => n.Id.equals(kept.Id))).toBe(true);
    expect(notes.some((n) => n.Id.equals(deleted.Id))).toBe(false);
  });

  it("updates a note", async () => {
    const campaignId = await createCampaign();
    const authorId = await createUser();
    const note = Note.create({
      campaignId,
      authorId: UserId.fromString(authorId),
      title: uniqueTitle(),
    });
    await repository.create(note);

    note.changeTitle(uniqueTitle());
    note.changeContent("New content");
    await repository.update(note);

    const found = await repository.findById(note.Id);
    expect(found?.Title).toBe(note.Title);
    expect(found?.Content).toBe("New content");
  });

  it("createWithLinks persists the note and its links atomically", async () => {
    const campaignId = await createCampaign();
    const authorId = await createUser();
    const target = Note.create({
      campaignId,
      authorId: UserId.fromString(authorId),
      title: uniqueTitle(),
    });
    await repository.create(target);
    const note = Note.create({
      campaignId,
      authorId: UserId.fromString(authorId),
      title: uniqueTitle(),
    });
    const link = NoteLink.create({
      noteId: note.Id.toString(),
      targetNoteId: target.Id.toString(),
    });

    await repository.createWithLinks(note, [link]);

    const found = await repository.findById(note.Id);
    expect(found).not.toBeNull();
    const links = await prisma.noteLink.findMany({
      where: { noteId: note.Id.toString() },
    });
    expect(links).toHaveLength(1);
    expect(links[0].targetNoteId).toBe(target.Id.toString());
  });

  it("updateWithLinks persists the note and replaces its links atomically", async () => {
    const campaignId = await createCampaign();
    const authorId = await createUser();
    const targetA = Note.create({
      campaignId,
      authorId: UserId.fromString(authorId),
      title: uniqueTitle(),
    });
    const targetB = Note.create({
      campaignId,
      authorId: UserId.fromString(authorId),
      title: uniqueTitle(),
    });
    await repository.create(targetA);
    await repository.create(targetB);
    const note = Note.create({
      campaignId,
      authorId: UserId.fromString(authorId),
      title: uniqueTitle(),
    });
    await repository.createWithLinks(note, [
      NoteLink.create({
        noteId: note.Id.toString(),
        targetNoteId: targetA.Id.toString(),
      }),
    ]);

    note.changeContent("updated");
    await repository.updateWithLinks(note, [
      NoteLink.create({
        noteId: note.Id.toString(),
        targetNoteId: targetB.Id.toString(),
      }),
    ]);

    const links = await prisma.noteLink.findMany({
      where: { noteId: note.Id.toString() },
    });
    expect(links).toHaveLength(1);
    expect(links[0].targetNoteId).toBe(targetB.Id.toString());
  });
});

describe("PrismaNoteRepository stale writes", () => {
  it("a title-only save from a stale read leaves a concurrent content save's links alone", async () => {
    const campaignId = await createCampaign();
    const authorId = await createUser();
    const target = Note.create({
      campaignId,
      authorId: UserId.fromString(authorId),
      title: uniqueTitle(),
    });
    await repository.create(target);
    const note = Note.create({
      campaignId,
      authorId: UserId.fromString(authorId),
      title: uniqueTitle(),
    });
    await repository.create(note);

    const renaming = (await repository.findById(note.Id))!;
    const editing = (await repository.findById(note.Id))!;
    editing.changeContent(`[[x|note:${target.Id.toString()}]]`);
    await repository.updateWithLinks(editing, [
      NoteLink.create({
        noteId: note.Id.toString(),
        targetNoteId: target.Id.toString(),
      }),
    ]);

    // NoteService passes null for a save that didn't change the content.
    renaming.changeTitle("Renamed");
    await repository.updateWithLinks(renaming, null);

    const links = await prisma.noteLink.findMany({
      where: { noteId: note.Id.toString() },
    });
    expect(links.map((link) => link.targetNoteId)).toEqual([
      target.Id.toString(),
    ]);
    const stored = await repository.findById(note.Id);
    expect(stored?.Title).toBe("Renamed");
    expect(stored?.Content).toBe(`[[x|note:${target.Id.toString()}]]`);
  });

  it("does not bring back a note deleted after the save read it", async () => {
    const campaignId = await createCampaign();
    const authorId = await createUser();
    const note = Note.create({
      campaignId,
      authorId: UserId.fromString(authorId),
      title: uniqueTitle(),
    });
    await repository.create(note);

    // The editor's save read the note...
    const stale = (await repository.findById(note.Id))!;
    // ...then someone deleted it...
    const deleting = (await repository.findById(note.Id))!;
    deleting.delete();
    expect(await repository.softDelete(deleting)).toBe(true);

    // ...and the save landed. It must not write deletedAt: null back.
    stale.changeContent("autosave");
    await expect(repository.updateWithLinks(stale, [])).rejects.toThrow(
      NotFoundError,
    );
    expect(await repository.findById(note.Id)).toBeNull();
    // A second delete reports that it found nothing to delete.
    expect(await repository.softDelete(deleting)).toBe(false);
  });

  it("refuses a conditional save when another save landed after it read the note", async () => {
    const campaignId = await createCampaign();
    const authorId = await createUser();
    const note = Note.create({
      campaignId,
      authorId: UserId.fromString(authorId),
      title: uniqueTitle(),
    });
    await repository.create(note);

    const mine = (await repository.findById(note.Id))!;
    const seen = mine.UpdatedAt;
    const theirs = (await repository.findById(note.Id))!;
    // Make sure the other save's timestamp differs from the one I read.
    while (Date.now() <= seen.getTime()) {
      await new Promise((resolve) => setImmediate(resolve));
    }
    theirs.changeContent("their edit");
    await repository.updateWithLinks(theirs, null);

    mine.changeContent("my edit");
    await expect(
      repository.updateWithLinks(mine, null, { expectedUpdatedAt: seen }),
    ).rejects.toThrow(ValidationError);
    expect((await repository.findById(note.Id))?.Content).toBe("their edit");
  });

  it("writes visibility and recipients together, so two saves can't leave a SHARED note with recipients", async () => {
    const campaignId = await createCampaign();
    const authorId = await createUser();
    const alice = UserId.fromString(await createUser());
    const bob = UserId.fromString(await createUser());
    // Recipients are locked as members when written (lockCampaignMembers).
    await prisma.campaignMember.createMany({
      data: [alice, bob].map((userId) => ({
        campaignId,
        userId: userId.toString(),
        role: "PLAYER" as const,
      })),
    });
    const note = Note.create({
      campaignId,
      authorId: UserId.fromString(authorId),
      title: uniqueTitle(),
      visibility: NoteVisibility.TARGETED,
      recipientIds: [alice],
    });
    await repository.create(note);

    // Two editors read the note while it was TARGETED to alice.
    const addsBob = (await repository.findById(note.Id))!;
    const makesShared = (await repository.findById(note.Id))!;

    makesShared.changeVisibility(NoteVisibility.SHARED);
    await repository.update(makesShared);
    // Writing only the recipient list here left a SHARED note with two
    // recipients, which the aggregate refuses — the note, and every note
    // list it sat in, then failed to load.
    addsBob.changeVisibility(NoteVisibility.TARGETED, [alice, bob]);
    await repository.update(addsBob);

    const found = await repository.findById(note.Id);
    expect(found?.Visibility).toBe(NoteVisibility.TARGETED);
    expect(found?.RecipientIds.map((id) => id.toString()).sort()).toEqual(
      [alice.toString(), bob.toString()].sort(),
    );
  });

  it("does not let a content save revert a concurrent move", async () => {
    const campaignId = await createCampaign();
    const authorId = await createUser();
    const parent = Note.create({
      campaignId,
      authorId: UserId.fromString(authorId),
      title: uniqueTitle(),
    });
    const note = Note.create({
      campaignId,
      authorId: UserId.fromString(authorId),
      title: uniqueTitle(),
    });
    await repository.create(parent);
    await repository.create(note);

    const stale = (await repository.findById(note.Id))!;
    await repository.withMoveLock(campaignId, (setParent) =>
      setParent(note.Id, parent.Id),
    );
    stale.changeContent("edited");
    await repository.update(stale);

    const found = await repository.findById(note.Id);
    expect(found?.ParentNoteId?.toString()).toBe(parent.Id.toString());
    expect(found?.Content).toBe("edited");
  });

  it("serializes moves so the second sees the first's tree", async () => {
    const campaignId = await createCampaign();
    const authorId = await createUser();
    const note = Note.create({
      campaignId,
      authorId: UserId.fromString(authorId),
      title: uniqueTitle(),
    });
    await repository.create(note);

    const order: string[] = [];
    let releaseFirst!: () => void;
    const firstHolds = new Promise<void>((resolve) => {
      releaseFirst = resolve;
    });
    let firstStarted!: () => void;
    const firstHasLock = new Promise<void>((resolve) => {
      firstStarted = resolve;
    });
    const first = repository.withMoveLock(campaignId, async () => {
      order.push("first:start");
      firstStarted();
      await firstHolds;
      order.push("first:end");
    });
    // Signalled from inside the callback, which only runs once the lock is
    // held — rather than a fixed sleep that a slow pool could outlast.
    await firstHasLock;
    const second = repository.withMoveLock(campaignId, async () => {
      order.push("second");
    });
    // Proof the second is actually queued on the lock, not merely not yet
    // started: wait until Postgres reports a backend waiting on an advisory
    // lock. Bounded so a regression that never blocks fails rather than hangs.
    await waitForAdvisoryLockWaiter();
    releaseFirst();
    await Promise.all([first, second]);

    expect(order).toEqual(["first:start", "first:end", "second"]);
  });

  it("does not make an open edit stale by moving the note", async () => {
    const campaignId = await createCampaign();
    const authorId = UserId.fromString(await createUser());
    const parent = Note.create({ campaignId, authorId, title: uniqueTitle() });
    const note = Note.create({ campaignId, authorId, title: uniqueTitle() });
    await repository.create(parent);
    await repository.create(note);

    const mine = (await repository.findById(note.Id))!;
    const seen = mine.UpdatedAt;
    while (Date.now() <= seen.getTime()) {
      await new Promise((resolve) => setImmediate(resolve));
    }
    await repository.withMoveLock(campaignId, (setParent) =>
      setParent(note.Id, parent.Id),
    );

    mine.changeContent("my edit");
    await repository.updateWithLinks(mine, null, { expectedUpdatedAt: seen });
    const found = await repository.findById(note.Id);
    expect(found?.Content).toBe("my edit");
    expect(found?.ParentNoteId?.equals(parent.Id)).toBe(true);
  });

  it("does not make an open edit stale by re-parenting it in a cascade delete", async () => {
    const campaignId = await createCampaign();
    const authorId = UserId.fromString(await createUser());
    const root = Note.create({ campaignId, authorId, title: uniqueTitle() });
    await repository.create(root);
    const child = Note.create({
      campaignId,
      authorId,
      title: uniqueTitle(),
      parentNoteId: root.Id,
    });
    await repository.create(child);

    const mine = (await repository.findById(child.Id))!;
    const seen = mine.UpdatedAt;
    while (Date.now() <= seen.getTime()) {
      await new Promise((resolve) => setImmediate(resolve));
    }
    await repository.deleteTree(root.Id, (note) => note.Id.equals(root.Id));

    mine.changeContent("my edit");
    await repository.updateWithLinks(mine, null, { expectedUpdatedAt: seen });
    const found = await repository.findById(child.Id);
    expect(found?.Content).toBe("my edit");
    expect(found?.ParentNoteId).toBeNull();
  });

  it("deleteTree deletes the accepted subtree and moves the rest up, atomically", async () => {
    const campaignId = await createCampaign();
    const authorId = UserId.fromString(await createUser());
    const make = async (title: string, parent: Note | null) => {
      const note = Note.create({
        campaignId,
        authorId,
        title,
        parentNoteId: parent?.Id ?? null,
      });
      await repository.create(note);
      return note;
    };
    const top = await make("top", null);
    const root = await make("root", top);
    const child = await make("child", root);
    const grandchild = await make("grandchild", child);
    const kept = await make("kept", root);
    const keptChild = await make("kept-child", kept);
    await prisma.noteLink.create({
      data: {
        id: randomUUID(),
        noteId: top.Id.toString(),
        targetNoteId: child.Id.toString(),
      },
    });

    const deleted = await repository.deleteTree(
      root.Id,
      (note) => note.Title !== "kept",
    );

    expect(new Set(deleted)).toEqual(
      new Set([root, child, grandchild].map((n) => n.Id.toString())),
    );
    expect(await repository.findById(root.Id)).toBeNull();
    expect(await repository.findById(grandchild.Id)).toBeNull();
    const survivor = await repository.findById(kept.Id);
    expect(survivor?.ParentNoteId?.equals(top.Id)).toBe(true);
    expect(
      (await repository.findById(keptChild.Id))?.ParentNoteId?.equals(kept.Id),
    ).toBe(true);
    expect(
      await prisma.noteLink.count({
        where: { targetNoteId: child.Id.toString() },
      }),
    ).toBe(0);

    expect(await repository.deleteTree(root.Id, () => true)).toBeNull();
  });
});

async function waitForAdvisoryLockWaiter(): Promise<void> {
  for (let attempt = 0; attempt < 200; attempt += 1) {
    const rows = await prisma.$queryRaw<Array<{ waiting: bigint }>>`
      SELECT count(*) AS waiting FROM pg_stat_activity
      WHERE wait_event_type = 'Lock' AND wait_event = 'advisory'
    `;

    if (Number(rows[0]?.waiting ?? 0) > 0) {
      return;
    }

    await new Promise((resolve) => setTimeout(resolve, 10));
  }

  throw new Error("No transaction ever queued on the note-tree lock.");
}

describe("PrismaNoteRepository roots as the viewer sees them", () => {
  it("lists a note whose parent is hidden from the viewer or deleted as a root", async () => {
    const campaignId = await createCampaign();
    const gm = await createUser();
    const player = await createUser();
    const secretParent = Note.create({
      campaignId,
      authorId: UserId.fromString(gm),
      title: uniqueTitle(),
      visibility: NoteVisibility.PRIVATE,
    });
    const deletedParent = Note.create({
      campaignId,
      authorId: UserId.fromString(gm),
      title: uniqueTitle(),
    });
    await repository.create(secretParent);
    await repository.create(deletedParent);
    const underSecret = Note.create({
      campaignId,
      authorId: UserId.fromString(player),
      title: uniqueTitle(),
      parentNoteId: secretParent.Id,
    });
    const underDeleted = Note.create({
      campaignId,
      authorId: UserId.fromString(player),
      title: uniqueTitle(),
      parentNoteId: deletedParent.Id,
    });
    await repository.create(underSecret);
    await repository.create(underDeleted);
    deletedParent.delete();
    await repository.softDelete(deletedParent);

    const forPlayer = await repository.findVisiblePage({
      campaignId,
      viewer: { userId: UserId.fromString(player), role: "PLAYER" },
      rootsOnly: true,
      limit: 50,
    });
    expect(forPlayer.map((n) => n.Id.toString()).sort()).toEqual(
      [underSecret.Id.toString(), underDeleted.Id.toString()].sort(),
    );

    // The Storyteller sees the PRIVATE parent, so its child is not a root.
    const forGm = await repository.findVisiblePage({
      campaignId,
      viewer: { userId: UserId.fromString(gm), role: "STORYTELLER" },
      rootsOnly: true,
      limit: 50,
    });
    expect(forGm.map((n) => n.Id.toString()).sort()).toEqual(
      [secretParent.Id.toString(), underDeleted.Id.toString()].sort(),
    );
  });
});

describe("PrismaNoteRepository.findVisiblePage", () => {
  const BASE = Date.parse("2026-01-01T00:00:00.000Z");

  /** Bulk-seeds notes with strictly increasing createdAt (index = age rank). */
  async function seed(
    campaignId: string,
    authorId: string,
    rows: Array<{
      visibility: "SHARED" | "PRIVATE" | "TARGETED";
      parentNoteId?: string | null;
      authorId?: string;
    }>,
  ): Promise<string[]> {
    const ids = rows.map(() => randomUUID());
    await prisma.note.createMany({
      data: rows.map((row, i) => ({
        id: ids[i],
        campaignId,
        authorId: row.authorId ?? authorId,
        parentNoteId: row.parentNoteId ?? null,
        title: `note-${i}`,
        content: "",
        visibility: row.visibility,
        createdAt: new Date(BASE + i * 1000),
      })),
    });
    return ids;
  }

  async function drain(
    campaignId: string,
    viewer: { userId: UserId; role: "PLAYER" | "STORYTELLER" },
    limit: number,
    rootsOnly = false,
  ): Promise<string[]> {
    const out: string[] = [];
    let afterId: string | undefined;
    for (let guard = 0; guard < 50; guard += 1) {
      const page = await repository.findVisiblePage({
        campaignId,
        viewer,
        limit,
        afterId,
        rootsOnly,
      });
      out.push(...page.map((n) => n.Id.toString()));
      if (page.length < limit) {
        return out;
      }
      afterId = page[page.length - 1].Id.toString();
    }
    throw new Error("did not terminate");
  }

  it("does not drop the newest notes of a campaign with more than 500", async () => {
    const campaignId = await createCampaign();
    const author = await createUser();
    const ids = await seed(
      campaignId,
      author,
      Array.from({ length: 620 }, () => ({ visibility: "SHARED" as const })),
    );

    const first = await repository.findVisiblePage({
      campaignId,
      viewer: { userId: UserId.fromString(author), role: "STORYTELLER" },
      limit: 500,
    });
    expect(first).toHaveLength(500);

    const all = await drain(
      campaignId,
      { userId: UserId.fromString(author), role: "STORYTELLER" },
      500,
    );
    expect(all).toEqual(ids);
  });

  it("does not let Storyteller-only notes eat a Player's page", async () => {
    const campaignId = await createCampaign();
    const gm = await createUser();
    const player = await createUser();
    // 450 oldest are PRIVATE to the GM; the 120 newest are shared.
    const rows = [
      ...Array.from({ length: 450 }, () => ({
        visibility: "PRIVATE" as const,
      })),
      ...Array.from({ length: 120 }, () => ({ visibility: "SHARED" as const })),
    ];
    const ids = await seed(campaignId, gm, rows);

    const page = await repository.findVisiblePage({
      campaignId,
      viewer: { userId: UserId.fromString(player), role: "PLAYER" },
      limit: 500,
    });

    expect(page.map((n) => n.Id.toString())).toEqual(ids.slice(450));
  });

  it("applies the same visibility rules as canViewNote", async () => {
    const campaignId = await createCampaign();
    const gm = await createUser();
    const player = await createUser();
    const other = await createUser();
    const ids = await seed(campaignId, gm, [
      { visibility: "SHARED" }, // 0 visible
      { visibility: "PRIVATE" }, // 1 hidden from player, visible to GM
      { visibility: "PRIVATE", authorId: player }, // 2 own private
      { visibility: "TARGETED" }, // 3 targeted at someone else
      { visibility: "TARGETED" }, // 4 targeted at player
      { visibility: "TARGETED", authorId: player }, // 5 own targeted
    ]);
    await prisma.noteRecipient.create({
      data: { noteId: ids[4], userId: player },
    });
    await prisma.noteRecipient.create({
      data: { noteId: ids[3], userId: other },
    });
    await prisma.noteRecipient.create({
      data: { noteId: ids[5], userId: other },
    });

    const asPlayer = await drain(
      campaignId,
      { userId: UserId.fromString(player), role: "PLAYER" },
      500,
    );
    expect(asPlayer).toEqual([ids[0], ids[2], ids[4], ids[5]]);

    // A Storyteller sees PRIVATE (ids[2]) but, like canViewNote, not other people's
    // TARGETED handouts.
    const asGm = await drain(
      campaignId,
      { userId: UserId.fromString(gm), role: "STORYTELLER" },
      500,
    );
    expect(asGm).toEqual([ids[0], ids[1], ids[2], ids[3], ids[4]]);
  });

  it("pages stably across notes sharing one createdAt", async () => {
    const campaignId = await createCampaign();
    const author = await createUser();
    const sameInstant = new Date(BASE);
    const ids = Array.from({ length: 25 }, () => randomUUID());
    await prisma.note.createMany({
      data: ids.map((id) => ({
        id,
        campaignId,
        authorId: author,
        title: "tie",
        content: "",
        createdAt: sameInstant,
      })),
    });

    const got = await drain(
      campaignId,
      { userId: UserId.fromString(author), role: "STORYTELLER" },
      7,
    );

    expect(got).toHaveLength(25);
    expect(new Set(got).size).toBe(25);
  });

  it("pages roots only, with hidden notes not consuming the page", async () => {
    const campaignId = await createCampaign();
    const gm = await createUser();
    const player = await createUser();
    const [root] = await seed(campaignId, gm, [{ visibility: "SHARED" }]);
    const ids = await seed(campaignId, gm, [
      ...Array.from({ length: 5 }, () => ({
        visibility: "SHARED" as const,
        parentNoteId: root,
      })),
      { visibility: "PRIVATE" },
      { visibility: "SHARED" },
    ]);

    const roots = await drain(
      campaignId,
      { userId: UserId.fromString(player), role: "PLAYER" },
      1,
      true,
    );

    expect(roots).toEqual([root, ids[6]]);
  });

  it("rejects a cursor that is not a note of the campaign", async () => {
    const campaignId = await createCampaign();
    const author = await createUser();

    await expect(
      repository.findVisiblePage({
        campaignId,
        viewer: { userId: UserId.fromString(author), role: "STORYTELLER" },
        limit: 10,
        afterId: randomUUID(),
      }),
    ).rejects.toThrow(/cursor/i);
  });

  describe("encoded (createdAt, id) cursor", () => {
    const cursorOf = (note: Note) =>
      NotePageCursor.encode({
        createdAt: note.CreatedAt,
        id: note.Id.toString(),
      });

    it("drains a list sharing one createdAt without repeats or gaps", async () => {
      const campaignId = await createCampaign();
      const author = await createUser();
      const ids = Array.from({ length: 13 }, () => randomUUID());
      await prisma.note.createMany({
        data: ids.map((id) => ({
          id,
          campaignId,
          authorId: author,
          title: `tie-${id}`,
          content: "",
          visibility: "SHARED" as const,
          createdAt: new Date(BASE),
        })),
      });
      const viewer = {
        userId: UserId.fromString(author),
        role: "STORYTELLER" as const,
      };

      const got: string[] = [];
      let afterId: string | undefined;
      for (let guard = 0; guard < 10; guard += 1) {
        const page = await repository.findVisiblePage({
          campaignId,
          viewer,
          limit: 5,
          afterId,
        });
        got.push(...page.map((n) => n.Id.toString()));
        if (page.length < 5) break;
        afterId = cursorOf(page[page.length - 1]);
      }

      expect(got).toEqual([...ids].sort());
    });

    // The Storyteller makes the note a Player's page ended on PRIVATE: the
    // bare-id cursor would now be refused, the encoded one carries on.
    it("keeps paging after the cursor note is hidden from the viewer", async () => {
      const campaignId = await createCampaign();
      const gm = await createUser();
      const player = await createUser();
      const viewer = {
        userId: UserId.fromString(player),
        role: "PLAYER" as const,
      };
      const ids = await seed(
        campaignId,
        gm,
        Array.from({ length: 3 }, () => ({ visibility: "SHARED" as const })),
      );
      const [first] = await repository.findVisiblePage({
        campaignId,
        viewer,
        limit: 1,
      });
      await prisma.note.update({
        where: { id: ids[0] },
        data: { visibility: "PRIVATE" },
      });

      await expect(
        repository.findVisiblePage({
          campaignId,
          viewer,
          limit: 10,
          afterId: first.Id.toString(),
        }),
      ).rejects.toThrow(/cursor/i);
      const page = await repository.findVisiblePage({
        campaignId,
        viewer,
        limit: 10,
        afterId: cursorOf(first),
      });

      expect(page.map((n) => n.Id.toString())).toEqual([ids[1], ids[2]]);
    });

    // Unprobeable: no row is read, so a cursor naming a hidden note and one
    // naming nothing at the same position answer identically.
    it("answers a hidden note's position exactly like an empty one", async () => {
      const campaignId = await createCampaign();
      const gm = await createUser();
      const player = await createUser();
      const viewer = {
        userId: UserId.fromString(player),
        role: "PLAYER" as const,
      };
      const [, hidden, after] = await seed(campaignId, gm, [
        { visibility: "SHARED" },
        { visibility: "PRIVATE" },
        { visibility: "SHARED" },
      ]);
      const at = new Date(BASE + 1000);

      const viaHidden = await repository.findVisiblePage({
        campaignId,
        viewer,
        limit: 10,
        afterId: NotePageCursor.encode({ createdAt: at, id: hidden }),
      });
      const viaNothing = await repository.findVisiblePage({
        campaignId,
        viewer,
        limit: 10,
        afterId: NotePageCursor.encode({ createdAt: at, id: randomUUID() }),
      });

      expect(viaHidden.map((n) => n.Id.toString())).toEqual([after]);
      expect(viaNothing.map((n) => n.Id.toString())).toEqual([after]);
    });

    it("pages a note's children with it too", async () => {
      const campaignId = await createCampaign();
      const author = await createUser();
      const [parent] = await seed(campaignId, author, [
        { visibility: "SHARED" },
      ]);
      const children = await seed(
        campaignId,
        author,
        Array.from({ length: 3 }, () => ({
          visibility: "SHARED" as const,
          parentNoteId: parent,
        })),
      );
      const [first] = await repository.findChildrenPage(parent, { limit: 1 });

      const rest = await repository.findChildrenPage(parent, {
        limit: 10,
        afterId: cursorOf(first),
      });

      expect(rest.map((n) => n.Id.toString())).toEqual(children.slice(1));
    });
  });
});

describe("PrismaNoteRepository children and backlinks", () => {
  const BASE = Date.parse("2026-01-01T00:00:00.000Z");

  async function seedNotes(
    campaignId: string,
    authorId: string,
    rows: Array<{
      visibility: "SHARED" | "PRIVATE";
      parentNoteId?: string;
    }>,
  ): Promise<string[]> {
    const ids = rows.map(() => randomUUID());
    await prisma.note.createMany({
      data: rows.map((row, i) => ({
        id: ids[i],
        campaignId,
        authorId,
        parentNoteId: row.parentNoteId ?? null,
        title: `note-${i}`,
        content: "",
        visibility: row.visibility,
        createdAt: new Date(BASE + i * 1000),
      })),
    });
    return ids;
  }

  async function drain(
    query: Parameters<typeof repository.findVisiblePage>[0],
  ): Promise<string[]> {
    const out: string[] = [];
    let afterId: string | undefined;
    for (let guard = 0; guard < 50; guard += 1) {
      const page = await repository.findVisiblePage({ ...query, afterId });
      out.push(...page.map((n) => n.Id.toString()));
      if (page.length < query.limit) {
        return out;
      }
      afterId = page[page.length - 1].Id.toString();
    }
    throw new Error("did not terminate");
  }

  it("does not drop the newest backlinks of a note with more than 500, or let hidden ones eat a Player's page", async () => {
    const campaignId = await createCampaign();
    const gm = await createUser();
    const player = await createUser();
    const [target] = await seedNotes(campaignId, gm, [
      { visibility: "SHARED" },
    ]);
    // 450 Storyteller-only linkers (oldest) then 120 shared ones.
    const linkers = await seedNotes(campaignId, gm, [
      ...Array.from({ length: 450 }, () => ({
        visibility: "PRIVATE" as const,
      })),
      ...Array.from({ length: 120 }, () => ({ visibility: "SHARED" as const })),
    ]);
    await prisma.noteLink.createMany({
      data: linkers.map((noteId) => ({ noteId, targetNoteId: target })),
    });

    const asPlayer = await repository.findVisiblePage({
      campaignId,
      viewer: { userId: UserId.fromString(player), role: "PLAYER" },
      linksToNoteId: target,
      limit: 500,
    });
    expect(asPlayer.map((n) => n.Id.toString())).toEqual(linkers.slice(450));

    const asGm = await drain({
      campaignId,
      viewer: { userId: UserId.fromString(gm), role: "STORYTELLER" },
      linksToNoteId: target,
      limit: 500,
    });
    expect(asGm).toEqual(linkers);
  });

  // The batched first page must be, for every target, exactly what the
  // single read returns — visibility, order and the page cut included.
  it("answers many notes' first backlink pages exactly as findVisiblePage does", async () => {
    const campaignId = await createCampaign();
    const gm = await createUser();
    const player = await createUser();
    const targets = await seedNotes(campaignId, gm, [
      { visibility: "SHARED" },
      { visibility: "SHARED" },
      { visibility: "SHARED" },
    ]);
    const linkers = await seedNotes(campaignId, gm, [
      { visibility: "PRIVATE" },
      { visibility: "SHARED" },
      { visibility: "SHARED" },
      { visibility: "PRIVATE" },
      { visibility: "SHARED" },
    ]);
    // Linker i links to targets[i % 3]; the second linker links to two.
    await prisma.noteLink.createMany({
      data: [
        ...linkers.map((noteId, i) => ({
          noteId,
          targetNoteId: targets[i % 3],
        })),
        { noteId: linkers[1], targetNoteId: targets[0] },
      ],
    });

    for (const viewer of [
      { userId: UserId.fromString(player), role: "PLAYER" as const },
      { userId: UserId.fromString(gm), role: "STORYTELLER" as const },
    ]) {
      for (const limit of [1, 2, 500]) {
        const batched = await repository.findVisibleBacklinksForNotes({
          campaignId,
          viewer,
          noteIds: targets,
          limit,
        });

        for (const target of targets) {
          const single = await repository.findVisiblePage({
            campaignId,
            viewer,
            linksToNoteId: target,
            limit,
          });
          expect(
            (batched.get(target) ?? []).map((note) => note.Id.toString()),
          ).toEqual(single.map((note) => note.Id.toString()));
        }
      }
    }
  });

  it("pages the backlinks of an entity", async () => {
    const campaignId = await createCampaign();
    const gm = await createUser();
    const entity = await prisma.entity.create({
      data: {
        id: randomUUID(),
        campaignId,
        type: "npc",
        category: "LOCATION",
        name: `e-${randomUUID()}`,
        visibility: "PUBLIC",
      },
    });
    const linkers = await seedNotes(
      campaignId,
      gm,
      Array.from({ length: 520 }, () => ({ visibility: "SHARED" as const })),
    );
    const unrelated = await seedNotes(campaignId, gm, [
      { visibility: "SHARED" },
    ]);
    await prisma.noteLink.createMany({
      data: linkers.map((noteId) => ({ noteId, targetEntityId: entity.id })),
    });

    const got = await drain({
      campaignId,
      viewer: { userId: UserId.fromString(gm), role: "STORYTELLER" },
      linksToEntityId: entity.id,
      limit: 500,
    });

    expect(got).toEqual(linkers);
    expect(got).not.toContain(unrelated[0]);
  });

  it("lists a note's visible children with hidden ones not eating the page", async () => {
    const campaignId = await createCampaign();
    const gm = await createUser();
    const player = await createUser();
    const [parent] = await seedNotes(campaignId, gm, [
      { visibility: "SHARED" },
    ]);
    const children = await seedNotes(campaignId, gm, [
      ...Array.from({ length: 450 }, () => ({
        visibility: "PRIVATE" as const,
        parentNoteId: parent,
      })),
      ...Array.from({ length: 120 }, () => ({
        visibility: "SHARED" as const,
        parentNoteId: parent,
      })),
    ]);

    const page = await repository.findVisiblePage({
      campaignId,
      viewer: { userId: UserId.fromString(player), role: "PLAYER" },
      parentNoteId: parent,
      limit: 500,
    });

    expect(page.map((n) => n.Id.toString())).toEqual(children.slice(450));
  });

  it("findChildrenPage walks every child regardless of visibility, in pages", async () => {
    const campaignId = await createCampaign();
    const gm = await createUser();
    const [parent] = await seedNotes(campaignId, gm, [
      { visibility: "SHARED" },
    ]);
    const children = await seedNotes(
      campaignId,
      gm,
      Array.from({ length: 620 }, (_, i) => ({
        visibility: i % 2 === 0 ? ("PRIVATE" as const) : ("SHARED" as const),
        parentNoteId: parent,
      })),
    );

    const got: string[] = [];
    let afterId: string | undefined;
    for (let guard = 0; guard < 10; guard += 1) {
      const page = await repository.findChildrenPage(parent, {
        afterId,
        limit: 500,
      });
      got.push(...page.map((n) => n.Id.toString()));
      if (page.length < 500) break;
      afterId = page[page.length - 1].Id.toString();
    }

    expect(got).toEqual(children);
    await expect(
      repository.findChildrenPage(parent, { afterId: randomUUID(), limit: 5 }),
    ).rejects.toThrow(/cursor/i);
  });

  it("findAudienceBacklinkIds pages every member-read linker, whoever may read it", async () => {
    const campaignId = await createCampaign();
    const gm = await createUser();
    const recipient = await createUser();
    const entity = await prisma.entity.create({
      data: {
        id: randomUUID(),
        campaignId,
        type: "npc",
        category: "LOCATION",
        name: `e-${randomUUID()}`,
        visibility: "STORYTELLER",
      },
    });
    const [targetNote] = await seedNotes(campaignId, gm, [
      { visibility: "PRIVATE" },
    ]);
    const shared = await seedNotes(
      campaignId,
      gm,
      Array.from({ length: 5 }, () => ({ visibility: "SHARED" as const })),
    );
    const [privateLinker, deletedLinker, unrelated] = await seedNotes(
      campaignId,
      gm,
      [
        { visibility: "PRIVATE" },
        { visibility: "SHARED" },
        { visibility: "SHARED" },
      ],
    );
    // A handout addressed to someone else: no viewer-filtered read would
    // reach it from the Storyteller's side, and it still needs unpinning.
    const handout = randomUUID();
    await prisma.note.create({
      data: {
        id: handout,
        campaignId,
        authorId: gm,
        title: "handout",
        content: "",
        visibility: "TARGETED",
        recipients: { create: [{ userId: recipient }] },
      },
    });
    await prisma.note.update({
      where: { id: deletedLinker },
      data: { deletedAt: new Date() },
    });
    await prisma.noteLink.createMany({
      data: [...shared, privateLinker, deletedLinker, handout].flatMap(
        (noteId) => [
          { noteId, targetEntityId: entity.id },
          { noteId, targetNoteId: targetNote },
        ],
      ),
    });

    const expected = [...shared, handout].sort();
    for (const target of [{ entityId: entity.id }, { noteId: targetNote }]) {
      const first = await repository.findAudienceBacklinkIds({
        campaignId,
        target,
        limit: 4,
      });
      const rest = await repository.findAudienceBacklinkIds({
        campaignId,
        target,
        afterId: first[first.length - 1],
        limit: 4,
      });
      expect([...first, ...rest]).toEqual(expected);
      expect([...first, ...rest]).not.toContain(unrelated);
    }
    // Another campaign's id space is not searched.
    expect(
      await repository.findAudienceBacklinkIds({
        campaignId: await createCampaign(),
        target: { entityId: entity.id },
        limit: 10,
      }),
    ).toEqual([]);
  });
});

describe("PrismaNoteRepository recipients and membership", () => {
  it("refuses re-addressing a handout to someone removed meanwhile", async () => {
    const campaignId = await createCampaign();
    const authorId = await createUser();
    const stays = await createUser();
    const leaver = await createUser();
    await prisma.campaignMember.createMany({
      data: [stays, leaver].map((userId) => ({
        campaignId,
        userId,
        role: "PLAYER" as const,
      })),
    });
    const note = Note.create({
      campaignId,
      authorId: UserId.fromString(authorId),
      title: uniqueTitle(),
      visibility: NoteVisibility.TARGETED,
      recipientIds: [UserId.fromString(stays)],
    });
    await repository.create(note);

    const editing = (await repository.findById(note.Id))!;
    editing.changeVisibility(NoteVisibility.TARGETED, [
      UserId.fromString(stays),
      UserId.fromString(leaver),
    ]);
    // Removed after the service's membership check, before the write.
    await prisma.campaignMember.delete({
      where: { campaignId_userId: { campaignId, userId: leaver } },
    });

    await expect(repository.update(editing)).rejects.toThrow(
      "All note recipients must be members of the campaign.",
    );
    const found = await repository.findById(note.Id);
    expect(found?.RecipientIds.map((id) => id.toString())).toEqual([stays]);
  });
});

describe("PrismaNoteRepository.createWithLinks under a parent", () => {
  it("creates nothing when the check under the lock refuses", async () => {
    const campaignId = await createCampaign();
    const authorId = UserId.fromString(await createUser());
    const parent = Note.create({ campaignId, authorId, title: uniqueTitle() });
    await repository.create(parent);
    const child = Note.create({
      campaignId,
      authorId,
      title: uniqueTitle(),
      parentNoteId: parent.Id,
    });
    const seen: (string | undefined)[] = [];

    await expect(
      repository.createWithLinks(child, [], {
        verifyTree: async (tree) => {
          seen.push((await tree.findById(parent.Id))?.Id.toString());
          throw new NotFoundError("Parent note not found.");
        },
      }),
    ).rejects.toThrow("Parent note not found.");

    expect(seen).toEqual([parent.Id.toString()]);
    expect(await repository.findById(child.Id)).toBeNull();
  });

  it("lets more moves than the pool has connections finish", async () => {
    const campaignId = await createCampaign();
    const authorId = UserId.fromString(await createUser());
    const note = Note.create({ campaignId, authorId, title: uniqueTitle() });
    await repository.create(note);

    const moves = await Promise.all(
      Array.from({ length: 25 }, () =>
        repository.withMoveLock(campaignId, async (_setParent, tree) => {
          await tree.findChildrenPage(note.Id.toString(), { limit: 10 });
          return (await tree.findById(note.Id))?.Id.toString();
        }),
      ),
    );

    expect(new Set(moves)).toEqual(new Set([note.Id.toString()]));
  });
});
