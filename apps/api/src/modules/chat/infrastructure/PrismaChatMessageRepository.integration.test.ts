import { afterEach, describe, expect, it, vi } from "vitest";
import { randomUUID } from "node:crypto";
import {
  ChatMessage,
  ChatMessageId,
  ChatMessageVisibility,
  User,
} from "@campaignos/domain";
import { encryptEmail, hashEmailForLookup, prisma } from "@campaignos/database";
import { PrismaChatMessageRepository } from "./PrismaChatMessageRepository";

const repository = new PrismaChatMessageRepository();
const createdCampaignIds: string[] = [];
const createdUserIds: string[] = [];

async function createCampaign(): Promise<string> {
  const campaign = await prisma.campaign.create({
    data: { id: randomUUID(), name: `test-campaign-${randomUUID()}` },
  });
  createdCampaignIds.push(campaign.id);
  return campaign.id;
}

async function createUser(): Promise<string> {
  const rawEmail = `test-user-${randomUUID()}@example.com`;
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

/**
 * Writes a message at an exact instant, bypassing `ChatMessage.send`'s
 * `new Date()`. Every test here is about ordering, so the timestamps have to
 * be chosen, not observed — and the ones that matter are the *identical*ones.
 */
async function seed(
  campaignId: string,
  authorUserId: string,
  body: string,
  createdAt: Date,
  id = randomUUID(),
): Promise<ChatMessage> {
  const message = ChatMessage.rehydrate({
    id: ChatMessageId.fromString(id),
    campaignId,
    authorUserId,
    body,
    visibility: ChatMessageVisibility.PARTY,
    recipientUserIds: [],
    createdAt,
    inCharacter: false,
    editedAt: null,
    deletedAt: null,
  });
  await repository.create(message);
  return message;
}

afterEach(async () => {
  if (createdCampaignIds.length > 0) {
    // Messages cascade off the campaign.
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

describe("PrismaChatMessageRepository", () => {
  it("creates a message and finds it by id", async () => {
    const campaignId = await createCampaign();
    const authorUserId = await createUser();
    const message = ChatMessage.send({
      campaignId,
      authorUserId,
      body: "The door is unlocked.",
    });

    await repository.create(message);
    const found = await repository.findById(message.Id);

    expect(found?.Body).toBe("The door is unlocked.");
    expect(found?.CampaignId).toBe(campaignId);
    expect(found?.AuthorUserId).toBe(authorUserId);
  });

  it("returns null for an unknown id", async () => {
    await expect(
      repository.findById(ChatMessageId.fromString(randomUUID())),
    ).resolves.toBeNull();
  });

  it("pages newest-first and reports hasMore", async () => {
    const campaignId = await createCampaign();
    const authorUserId = await createUser();
    for (let index = 0; index < 5; index++) {
      await seed(
        campaignId,
        authorUserId,
        `message-${index}`,
        new Date(Date.UTC(2024, 0, 1, 0, 0, index)),
      );
    }

    const first = await repository.findByCampaignPage(campaignId, null, 2);

    expect(first.messages.map((m) => m.Body)).toEqual([
      "message-4",
      "message-3",
    ]);
    expect(first.hasMore).toBe(true);

    const second = await repository.findByCampaignPage(
      campaignId,
      first.messages[1].Cursor,
      2,
    );

    expect(second.messages.map((m) => m.Body)).toEqual([
      "message-2",
      "message-1",
    ]);
    expect(second.hasMore).toBe(true);

    const third = await repository.findByCampaignPage(
      campaignId,
      second.messages[1].Cursor,
      2,
    );

    expect(third.messages.map((m) => m.Body)).toEqual(["message-0"]);
    expect(third.hasMore).toBe(false);
  });

  /**
   * The reason the cursor carries an id. With a createdAt-only cursor
   * (`createdAt < before`, which is what the dice-roll feed does), the three
   * messages sharing an instant land on the wrong side of a strict `<` and
   * every one of them after the page boundary is lost — silently, with
   * `hasMore` still reporting true.
   */
  it("does not drop messages that share a timestamp across a page boundary", async () => {
    const campaignId = await createCampaign();
    const authorUserId = await createUser();
    const sameInstant = new Date(Date.UTC(2024, 0, 1, 12, 0, 0, 500));

    for (let index = 0; index < 5; index++) {
      await seed(campaignId, authorUserId, `tied-${index}`, sameInstant);
    }

    const seen: string[] = [];
    let cursor = null as ChatMessage["Cursor"] | null;
    let hasMore = true;

    while (hasMore) {
      const page = await repository.findByCampaignPage(campaignId, cursor, 2);
      seen.push(...page.messages.map((m) => m.Body));
      hasMore = page.hasMore;
      cursor = page.messages.at(-1)?.Cursor ?? null;
      expect(page.messages.length).toBeGreaterThan(0);
    }

    expect(seen).toHaveLength(5);
    expect(new Set(seen).size).toBe(5);
  });

  it("scopes a page to its own campaign", async () => {
    const campaignId = await createCampaign();
    const otherCampaignId = await createCampaign();
    const authorUserId = await createUser();
    const at = new Date(Date.UTC(2024, 0, 1));

    await seed(campaignId, authorUserId, "ours", at);
    await seed(otherCampaignId, authorUserId, "theirs", at);

    const page = await repository.findByCampaignPage(campaignId, null, 10);

    expect(page.messages.map((m) => m.Body)).toEqual(["ours"]);
  });

  it("returns catch-up messages oldest-first, excluding the cursor itself", async () => {
    const campaignId = await createCampaign();
    const authorUserId = await createUser();
    const anchor = await seed(
      campaignId,
      authorUserId,
      "anchor",
      new Date(Date.UTC(2024, 0, 1, 0, 0, 0)),
    );
    await seed(
      campaignId,
      authorUserId,
      "missed-1",
      new Date(Date.UTC(2024, 0, 1, 0, 0, 1)),
    );
    await seed(
      campaignId,
      authorUserId,
      "missed-2",
      new Date(Date.UTC(2024, 0, 1, 0, 0, 2)),
    );

    const since = await repository.findByCampaignSince(
      campaignId,
      anchor.Cursor,
      10,
    );

    expect(since.messages.map((m) => m.Body)).toEqual(["missed-1", "missed-2"]);
    expect(since.hasMore).toBe(false);
  });

  // The skew backoff the service applies: an empty id starts the window at
  // the first message of the instant, so a row stamped exactly then is kept.
  it("includes every message at the cursor's instant when the id half is empty", async () => {
    const campaignId = await createCampaign();
    const authorUserId = await createUser();
    const at = new Date(Date.UTC(2024, 0, 1, 0, 0, 0));
    await seed(campaignId, authorUserId, "late-commit", at);

    const since = await repository.findByCampaignSince(
      campaignId,
      { createdAt: at, id: "" },
      10,
    );

    expect(since.messages.map((m) => m.Body)).toEqual(["late-commit"]);
  });

  it("reports hasMore when the gap is bigger than one catch-up page", async () => {
    const campaignId = await createCampaign();
    const authorUserId = await createUser();
    const anchor = await seed(
      campaignId,
      authorUserId,
      "anchor",
      new Date(Date.UTC(2024, 0, 1, 0, 0, 0)),
    );
    for (let index = 1; index <= 4; index++) {
      await seed(
        campaignId,
        authorUserId,
        `missed-${index}`,
        new Date(Date.UTC(2024, 0, 1, 0, 0, index)),
      );
    }

    const since = await repository.findByCampaignSince(
      campaignId,
      anchor.Cursor,
      2,
    );

    expect(since.messages.map((m) => m.Body)).toEqual(["missed-1", "missed-2"]);
    expect(since.hasMore).toBe(true);
  });

  it("catches up across a tied timestamp without replaying the cursor's own message", async () => {
    const campaignId = await createCampaign();
    const authorUserId = await createUser();
    const sameInstant = new Date(Date.UTC(2024, 0, 1, 12, 0, 0, 500));

    const messages = [
      await seed(campaignId, authorUserId, "tied-a", sameInstant),
      await seed(campaignId, authorUserId, "tied-b", sameInstant),
      await seed(campaignId, authorUserId, "tied-c", sameInstant),
    ].sort((a, b) => a.Id.toString().localeCompare(b.Id.toString()));

    const since = await repository.findByCampaignSince(
      campaignId,
      messages[0].Cursor,
      10,
    );

    expect(since.messages.map((m) => m.Id.toString())).toEqual([
      messages[1].Id.toString(),
      messages[2].Id.toString(),
    ]);
  });

  it("round-trips a whisper's recipients", async () => {
    const campaignId = await createCampaign();
    const authorUserId = await createUser();
    const first = await createUser();
    const second = await createUser();

    const whisper = ChatMessage.send({
      campaignId,
      authorUserId,
      body: "Meet me behind the chapel.",
      visibility: ChatMessageVisibility.WHISPER,
      recipientUserIds: [first, second],
    });
    await repository.create(whisper);

    const found = await repository.findById(whisper.Id);

    expect(found?.Visibility).toBe(ChatMessageVisibility.WHISPER);
    expect(found?.RecipientUserIds.sort()).toEqual([first, second].sort());
  });

  // Hydrating recipients is not optional on any read path: a whisper that
  // comes back with an empty recipient list reads as addressed to nobody,
  // which hides it from the very people it was sent to.
  it("hydrates recipients on the paged feed and the catch-up alike", async () => {
    const campaignId = await createCampaign();
    const authorUserId = await createUser();
    const recipient = await createUser();

    const anchor = await seed(
      campaignId,
      authorUserId,
      "anchor",
      new Date(Date.UTC(2024, 0, 1, 0, 0, 0)),
    );
    const whisper = ChatMessage.rehydrate({
      id: ChatMessageId.fromString(randomUUID()),
      campaignId,
      authorUserId,
      body: "psst",
      visibility: ChatMessageVisibility.WHISPER,
      recipientUserIds: [recipient],
      createdAt: new Date(Date.UTC(2024, 0, 1, 0, 0, 1)),
      inCharacter: false,
      inCharacter: false,
      editedAt: null,
      deletedAt: null,
    });
    await repository.create(whisper);

    const page = await repository.findByCampaignPage(campaignId, null, 10);
    expect(
      page.messages.find((m) => m.Body === "psst")?.RecipientUserIds,
    ).toEqual([recipient]);

    const since = await repository.findByCampaignSince(
      campaignId,
      anchor.Cursor,
      10,
    );
    expect(
      since.messages.find((m) => m.Body === "psst")?.RecipientUserIds,
    ).toEqual([recipient]);
  });

  it("deletes a member's messages with the member", async () => {
    const campaignId = await createCampaign();
    const authorUserId = await createUser();
    const message = await seed(
      campaignId,
      authorUserId,
      "said something",
      new Date(Date.UTC(2024, 0, 1)),
    );

    await prisma.user.delete({ where: { id: authorUserId } });
    createdUserIds.length = 0;

    await expect(repository.findById(message.Id)).resolves.toBeNull();
  });
});

describe("PrismaChatMessageRepository — edits and retractions", () => {
  it("persists an edit and reads it back", async () => {
    const campaignId = await createCampaign();
    const authorUserId = await createUser();
    const message = await seed(
      campaignId,
      authorUserId,
      "orignal",
      new Date(Date.UTC(2024, 0, 1)),
    );

    message.edit("original");
    await repository.update(message);

    const found = await repository.findById(message.Id);
    expect(found?.Body).toBe("original");
    expect(found?.EditedAt).toBeInstanceOf(Date);
    expect(found?.DeletedAt).toBeNull();
  });

  // An edit that read the message before a delete committed must not write
  // the text back over the tombstone.
  it("refuses to write a stale edit over a retraction", async () => {
    const campaignId = await createCampaign();
    const authorUserId = await createUser();
    const seeded = await seed(
      campaignId,
      authorUserId,
      "secret plan",
      new Date(Date.UTC(2024, 0, 1)),
    );
    const editorsCopy = (await repository.findById(seeded.Id))!;
    const deletersCopy = (await repository.findById(seeded.Id))!;

    deletersCopy.delete();
    await expect(repository.update(deletersCopy)).resolves.toBe(true);

    editorsCopy.edit("secret plan, revised");
    await expect(repository.update(editorsCopy)).resolves.toBe(false);

    const found = await repository.findById(seeded.Id);
    expect(found?.isDeleted()).toBe(true);
    expect(found?.Body).toBe("");
  });

  it("persists a tombstone that keeps its place in the feed", async () => {
    const campaignId = await createCampaign();
    const authorUserId = await createUser();
    const first = await seed(
      campaignId,
      authorUserId,
      "one",
      new Date(Date.UTC(2024, 0, 1, 0, 0, 0)),
    );
    await seed(
      campaignId,
      authorUserId,
      "two",
      new Date(Date.UTC(2024, 0, 1, 0, 0, 1)),
    );

    first.delete();
    await repository.update(first);

    const page = await repository.findByCampaignPage(campaignId, null, 10);

    // Still two rows, still in the same order — a hard delete would leave a
    // hole a paginating client cannot tell from a dropped event.
    expect(page.messages.map((m) => m.Body)).toEqual(["two", ""]);
    expect(page.messages[1].isDeleted()).toBe(true);
  });

  /**
   * The whisper invariant behind ChatMessageMapper.toUpdate: an edit writes
   * three columns and never the recipient rows. Re-sending them would let a
   * typo fix silently re-address a message people have already read.
   */
  it("leaves a whisper's recipients alone across an edit", async () => {
    const campaignId = await createCampaign();
    const authorUserId = await createUser();
    const recipient = await createUser();
    const whisper = ChatMessage.rehydrate({
      id: ChatMessageId.fromString(randomUUID()),
      campaignId,
      authorUserId,
      body: "psst",
      visibility: ChatMessageVisibility.WHISPER,
      recipientUserIds: [recipient],
      createdAt: new Date(Date.UTC(2024, 0, 1)),
      inCharacter: false,
      editedAt: null,
      deletedAt: null,
    });
    await repository.create(whisper);

    whisper.edit("psst, over here");
    await repository.update(whisper);

    const found = await repository.findById(whisper.Id);
    expect(found?.RecipientUserIds).toEqual([recipient]);
    expect(found?.Body).toBe("psst, over here");
  });

  it("round-trips the in-character flag", async () => {
    const campaignId = await createCampaign();
    const authorUserId = await createUser();
    const message = ChatMessage.send({
      campaignId,
      authorUserId,
      body: "I draw my revolver",
      inCharacter: true,
    });
    await repository.create(message);

    await expect(
      repository.findById(message.Id).then((m) => m?.InCharacter),
    ).resolves.toBe(true);
  });
});

describe("PrismaChatMessageRepository.findByCampaignRevisedSince", () => {
  it("returns only what changed after the given instant, oldest revision first", async () => {
    const campaignId = await createCampaign();
    const authorUserId = await createUser();
    const at = new Date(Date.UTC(2024, 0, 1));
    const untouched = await seed(campaignId, authorUserId, "untouched", at);
    const edited = await seed(campaignId, authorUserId, "edited", at);
    const retracted = await seed(campaignId, authorUserId, "retracted", at);

    const before = new Date();
    edited.edit("edited once");
    await repository.update(edited);
    // Two revisions in one millisecond are ordered by id, which is random here.
    const editedAt = Date.now();
    await vi.waitUntil(() => Date.now() > editedAt, { interval: 1 });
    retracted.delete();
    await repository.update(retracted);

    const page = await repository.findByCampaignRevisedSince(
      campaignId,
      before,
      10,
    );

    // A message that never changed has a null revisedAt, which the `>`
    // comparison excludes on its own — that is why the query needs no
    // explicit null guard.
    expect(page.messages.map((m) => m.Id.toString())).not.toContain(
      untouched.Id.toString(),
    );
    expect(page.messages.map((m) => m.Id.toString())).toEqual([
      edited.Id.toString(),
      retracted.Id.toString(),
    ]);
    expect(page.hasMore).toBe(false);
  });

  /**
   * Inclusive at the boundary, deliberately. A strict comparison would drop a
   * revision made in the same millisecond as the `syncedAt` the client is
   * measuring from — and what falls into that window is a retraction that then
   * never reaches that client at all. Re-delivering one it already holds is
   * free: the feed merges by id and keeps whichever copy is further along.
   */
  it("includes a revision made in the same millisecond as the cursor", async () => {
    const campaignId = await createCampaign();
    const authorUserId = await createUser();
    const message = await seed(
      campaignId,
      authorUserId,
      "body",
      new Date(Date.UTC(2024, 0, 1)),
    );

    message.edit("corrected");
    await repository.update(message);

    const page = await repository.findByCampaignRevisedSince(
      campaignId,
      message.RevisedAt!,
      10,
    );

    expect(page.messages.map((m) => m.Body)).toEqual(["corrected"]);
  });

  it("excludes revisions strictly older than the cursor", async () => {
    const campaignId = await createCampaign();
    const authorUserId = await createUser();
    const message = await seed(
      campaignId,
      authorUserId,
      "body",
      new Date(Date.UTC(2024, 0, 1)),
    );

    message.edit("corrected");
    await repository.update(message);

    const page = await repository.findByCampaignRevisedSince(
      campaignId,
      new Date(message.RevisedAt!.getTime() + 1),
      10,
    );

    expect(page.messages).toEqual([]);
  });

  it("scopes revisions to their own campaign", async () => {
    const campaignId = await createCampaign();
    const otherCampaignId = await createCampaign();
    const authorUserId = await createUser();
    const at = new Date(Date.UTC(2024, 0, 1));
    const ours = await seed(campaignId, authorUserId, "ours", at);
    const theirs = await seed(otherCampaignId, authorUserId, "theirs", at);

    const before = new Date();
    ours.edit("ours, corrected");
    await repository.update(ours);
    theirs.edit("theirs, corrected");
    await repository.update(theirs);

    const page = await repository.findByCampaignRevisedSince(
      campaignId,
      before,
      10,
    );

    expect(page.messages.map((m) => m.Body)).toEqual(["ours, corrected"]);
  });

  it("reports hasMore when more revisions remain than one page", async () => {
    const campaignId = await createCampaign();
    const authorUserId = await createUser();
    const at = new Date(Date.UTC(2024, 0, 1));
    const messages = [];
    for (let index = 0; index < 3; index++) {
      messages.push(await seed(campaignId, authorUserId, `m-${index}`, at));
    }

    const before = new Date();
    for (const message of messages) {
      message.edit(`${message.Body}!`);
      await repository.update(message);
    }

    const page = await repository.findByCampaignRevisedSince(
      campaignId,
      before,
      2,
    );

    expect(page.messages).toHaveLength(2);
    expect(page.hasMore).toBe(true);
  });

  // A walk resuming from the last row a page returned must not read it again,
  // and must reach rows sharing its millisecond rather than stalling on them.
  it("resumes strictly after a (revisedAt, id) position", async () => {
    const campaignId = await createCampaign();
    const authorUserId = await createUser();
    const at = new Date(Date.UTC(2024, 0, 1));
    const messages = [];
    for (let index = 0; index < 3; index++) {
      messages.push(await seed(campaignId, authorUserId, `m-${index}`, at));
    }

    const before = new Date();
    for (const message of messages) {
      message.edit(`${message.Body}!`);
      await repository.update(message);
    }

    const all = await repository.findByCampaignRevisedSince(
      campaignId,
      before,
      10,
    );
    const first = await repository.findByCampaignRevisedSince(
      campaignId,
      before,
      1,
    );
    const last = first.messages[0];
    const rest = await repository.findByCampaignRevisedSince(
      campaignId,
      last.RevisedAt!,
      10,
      last.Id.toString(),
    );

    expect(rest.messages.map((m) => m.Id.toString())).toEqual(
      all.messages.slice(1).map((m) => m.Id.toString()),
    );
  });
});
