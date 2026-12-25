import { afterEach, describe, expect, it } from "vitest";
import { randomUUID } from "node:crypto";
import {
  SearchQuery,
  searchSnippetText,
  User,
  type SearchCandidate,
  type SearchScope,
} from "@campaignos/domain";
import { encryptEmail, hashEmailForLookup, prisma } from "@campaignos/database";

import {
  isStatementTimeout,
  PrismaSearchRepository,
} from "./PrismaSearchRepository";

const repository = new PrismaSearchRepository();
const createdCampaignIds: string[] = [];
const createdUserIds: string[] = [];

// Every test searches for this word, and seeds it into whichever column it is
// about. Nonsense on purpose: a real word risks colliding with a row some
// other suite left behind, and these tests assert on exact result sets.
const TERM = "zylophantic";

async function createCampaign(): Promise<string> {
  const campaign = await prisma.campaign.create({
    data: { id: randomUUID(), name: `search-test-${randomUUID()}` },
  });
  createdCampaignIds.push(campaign.id);
  return campaign.id;
}

async function createUser(): Promise<string> {
  const rawEmail = `search-user-${randomUUID()}@example.com`;
  const user = await prisma.user.create({
    data: {
      id: randomUUID(),
      email: encryptEmail(rawEmail),
      emailHash: hashEmailForLookup(rawEmail),
      password: "hashed-password-placeholder",
      campaignOsNumber: User.generateCampaignOsNumber(),
      displayName: "search-user",
    },
  });
  createdUserIds.push(user.id);
  return user.id;
}

const query = (text: string) => SearchQuery.parse(text);

// A Storyteller-tier scope: the SQL visibility cut lets everything through
// except whispers and handouts addressed to someone else, which no test using
// it seeds.
const WRITER: SearchScope = {
  viewerUserId: "storyteller-not-a-row",
  storytellerTier: true,
};

const playerScope = (viewerUserId: string): SearchScope => ({
  viewerUserId,
  storytellerTier: false,
});

function titles<T>(
  candidates: SearchCandidate<T>[],
  toTitle: (record: T) => string,
): string[] {
  return candidates.map((candidate) => toTitle(candidate.record));
}

afterEach(async () => {
  // No per-test schema isolation exists, so cleanup is load-bearing. Campaigns
  // cascade to everything seeded under them.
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

describe("PrismaSearchRepository", () => {
  describe("entities", () => {
    it("matches on name and on description", async () => {
      const campaignId = await createCampaign();
      await prisma.entity.createMany({
        data: [
          {
            id: randomUUID(),
            campaignId,
            type: "npc",
            category: "CHARACTER",
            hiddenFromGraph: false,
            name: `${TERM} Innkeeper`,
            description: "Runs the Gilded Cask.",
          },
          {
            id: randomUUID(),
            campaignId,
            type: "npc",
            category: "CHARACTER",
            hiddenFromGraph: false,
            name: "Nadia",
            description: `Knows about the ${TERM} rites.`,
          },
          {
            id: randomUUID(),
            campaignId,
            type: "npc",
            category: "CHARACTER",
            hiddenFromGraph: false,
            name: "Unrelated",
            description: "Nothing to do with anything.",
          },
        ],
      });

      const found = await repository.searchEntities(
        campaignId,
        query(TERM),
        10,
        0,
        WRITER,
      );

      expect(titles(found.candidates, (entity) => entity.Name)).toEqual([
        // The name hit is weighted 'A' and outranks the description hit.
        `${TERM} Innkeeper`,
        "Nadia",
      ]);
      expect(found.hasMore).toBe(false);
    });

    it("never indexes the character sheet", async () => {
      // The redaction rule that matters for entities: an entity a player may
      // see can carry a sheet they may not, so a sheet value must not be
      // findable — and must not be quotable in a snippet either.
      const campaignId = await createCampaign();
      await prisma.entity.create({
        data: {
          id: randomUUID(),
          campaignId,
          type: "npc",
          category: "CHARACTER",
          hiddenFromGraph: false,
          name: "Ordinary",
          description: "Nothing unusual.",
          extensionValues: { secretNote: `${TERM} is the murder weapon` },
        },
      });

      const found = await repository.searchEntities(
        campaignId,
        query(TERM),
        10,
        0,
        WRITER,
      );

      expect(found.candidates).toHaveLength(0);
    });

    it("excludes soft-deleted entities", async () => {
      const campaignId = await createCampaign();
      await prisma.entity.create({
        data: {
          id: randomUUID(),
          campaignId,
          type: "npc",
          category: "CHARACTER",
          hiddenFromGraph: false,
          name: `${TERM} ghost`,
          deletedAt: new Date(),
        },
      });

      const found = await repository.searchEntities(
        campaignId,
        query(TERM),
        10,
        0,
        WRITER,
      );

      expect(found.candidates).toHaveLength(0);
    });

    it("does not reach across campaigns", async () => {
      const mine = await createCampaign();
      const theirs = await createCampaign();
      await prisma.entity.create({
        data: {
          id: randomUUID(),
          campaignId: theirs,
          type: "npc",
          category: "CHARACTER",
          hiddenFromGraph: false,
          name: `${TERM} stranger`,
        },
      });

      const found = await repository.searchEntities(
        mine,
        query(TERM),
        10,
        0,
        WRITER,
      );

      expect(found.candidates).toHaveLength(0);
    });
  });

  describe("notes", () => {
    it("matches a phrase buried in the body and hydrates recipients", async () => {
      const campaignId = await createCampaign();
      const authorId = await createUser();
      const recipientId = await createUser();
      const noteId = randomUUID();

      await prisma.note.create({
        data: {
          id: noteId,
          campaignId,
          authorId,
          title: "Handout",
          // The match sits well past the opening line, which is the case a
          // head-of-text excerpt would report wrongly.
          content: `${"filler ".repeat(80)}the ${TERM} vial is missing`,
          visibility: "TARGETED",
          recipients: { create: [{ userId: recipientId }] },
        },
      });

      const found = await repository.searchNotes(
        campaignId,
        query(TERM),
        10,
        0,
        playerScope(recipientId),
      );

      expect(found.candidates).toHaveLength(1);
      const note = found.candidates[0].record;
      expect(note.Title).toBe("Handout");
      // Without this, canViewNote would hide a targeted note from the person
      // it was addressed to.
      expect(note.RecipientIds.map((id) => id.toString())).toEqual([
        recipientId,
      ]);
    });

    it("excludes soft-deleted notes", async () => {
      const campaignId = await createCampaign();
      const authorId = await createUser();
      await prisma.note.create({
        data: {
          id: randomUUID(),
          campaignId,
          authorId,
          title: `${TERM} draft`,
          content: "gone",
          deletedAt: new Date(),
        },
      });

      const found = await repository.searchNotes(
        campaignId,
        query(TERM),
        10,
        0,
        WRITER,
      );

      expect(found.candidates).toHaveLength(0);
    });
  });

  describe("events", () => {
    it("matches the in-fiction date as well as the title and body", async () => {
      const campaignId = await createCampaign();
      await prisma.event.createMany({
        data: [
          {
            id: randomUUID(),
            campaignId,
            title: "A delivery",
            description: "A crate arrives.",
            occurredAt: `Day 14, after the ${TERM}`,
            sortOrder: 1,
          },
          {
            id: randomUUID(),
            campaignId,
            title: `The ${TERM} rite`,
            description: "It begins.",
            occurredAt: "Day 15",
            sortOrder: 2,
          },
        ],
      });

      const found = await repository.searchEvents(
        campaignId,
        query(TERM),
        10,
        0,
        WRITER,
      );

      expect(titles(found.candidates, (event) => event.Title)).toEqual([
        // Title is weighted 'A', occurredAt only 'C'.
        `The ${TERM} rite`,
        "A delivery",
      ]);
    });
  });

  describe("sessions", () => {
    it("matches the summary and carries the attendee list", async () => {
      const campaignId = await createCampaign();
      const attendeeId = await createUser();
      const sessionId = randomUUID();

      await prisma.session.create({
        data: {
          id: sessionId,
          campaignId,
          sessionNumber: 1,
          date: new Date("2026-01-05"),
          summary: `The party found the ${TERM} in the cellar.`,
          attendees: { create: [{ userId: attendeeId }] },
        },
      });

      const found = await repository.searchSessions(
        campaignId,
        query(TERM),
        10,
        0,
        WRITER,
      );

      expect(found.candidates).toHaveLength(1);
      expect(found.candidates[0].record.session.SessionNumber).toBe(1);
      // canViewSession's fourth argument — without it a private session is
      // hidden from the people who were at the table.
      expect(found.candidates[0].record.attendeeUserIds).toEqual([attendeeId]);
    });
  });

  describe("chat messages", () => {
    it("matches the body and hydrates whisper recipients", async () => {
      const campaignId = await createCampaign();
      const authorUserId = await createUser();
      const recipientId = await createUser();

      await prisma.chatMessage.create({
        data: {
          id: randomUUID(),
          campaignId,
          authorUserId,
          body: `the ${TERM} vial is in your pack`,
          visibility: "WHISPER",
          recipients: { create: [{ userId: recipientId }] },
        },
      });

      const found = await repository.searchChatMessages(
        campaignId,
        query(TERM),
        10,
        0,
        playerScope(recipientId),
      );

      expect(found.candidates).toHaveLength(1);
      expect(found.candidates[0].record.RecipientUserIds).toEqual([
        recipientId,
      ]);
    });

    it("cannot find a retracted message", async () => {
      // Retraction empties the body rather than deleting the row (see
      // ChatMessage.delete and the `deletedAt` comment in the Prisma schema),
      // and the tsvector is generated from that body — so a tombstone falls
      // out of the index on its own. Asserted rather than assumed: the two
      // features were built separately, and "the search still returns what
      // someone took back" is the kind of thing that only shows up in play.
      const campaignId = await createCampaign();
      const authorUserId = await createUser();

      await prisma.chatMessage.create({
        data: {
          id: randomUUID(),
          campaignId,
          authorUserId,
          body: "",
          visibility: "PARTY",
          deletedAt: new Date(),
          revisedAt: new Date(),
        },
      });
      // A live message with the term, so a passing test cannot be an empty
      // campaign quietly matching nothing.
      await prisma.chatMessage.create({
        data: {
          id: randomUUID(),
          campaignId,
          authorUserId,
          body: `still standing: ${TERM}`,
          visibility: "PARTY",
        },
      });

      const found = await repository.searchChatMessages(
        campaignId,
        query(TERM),
        10,
        0,
        WRITER,
      );

      expect(found.candidates).toHaveLength(1);
      expect(found.candidates[0].record.Body).toContain("still standing");
    });
  });

  describe("snippets", () => {
    it("centres the excerpt on the match rather than the start of the text", async () => {
      const campaignId = await createCampaign();
      const authorId = await createUser();
      await prisma.note.create({
        data: {
          id: randomUUID(),
          campaignId,
          authorId,
          title: "Long note",
          content: `${"opening words ".repeat(60)}the ${TERM} vial ${"closing words ".repeat(60)}`,
        },
      });

      const found = await repository.searchNotes(
        campaignId,
        query(TERM),
        10,
        0,
        WRITER,
      );

      const snippet = found.candidates[0].snippet;
      expect(searchSnippetText(snippet)).toContain(TERM);
      expect(snippet.some((segment) => segment.matched)).toBe(true);
      expect(
        snippet
          .filter((segment) => segment.matched)
          .map((segment) => segment.text.toLowerCase()),
      ).toEqual([TERM]);
    });

    it("falls back to the head of the text when the match was in the title", async () => {
      const campaignId = await createCampaign();
      await prisma.entity.create({
        data: {
          id: randomUUID(),
          campaignId,
          type: "npc",
          category: "CHARACTER",
          hiddenFromGraph: false,
          name: `${TERM} Innkeeper`,
          description: "Runs the Gilded Cask by the docks.",
        },
      });

      const found = await repository.searchEntities(
        campaignId,
        query(TERM),
        10,
        0,
        WRITER,
      );

      // Nothing to highlight in the description, but the description is still
      // the useful thing to show under the name.
      expect(searchSnippetText(found.candidates[0].snippet)).toContain(
        "Gilded Cask",
      );
      expect(found.candidates[0].snippet.every((s) => !s.matched)).toBe(true);
    });

    it("shows a note's wiki links as their labels, never as stored ids", async () => {
      const campaignId = await createCampaign();
      const authorId = await createUser();
      const id = randomUUID();
      await prisma.note.create({
        data: {
          id: randomUUID(),
          campaignId,
          authorId,
          title: "The truth",
          content: `[[The ${TERM} Keeper|entity:${id}]] met [[Hessa]] near [[Old rumours | note: ${id}]] [once].`,
          visibility: "SHARED",
        },
      });

      const found = await repository.searchNotes(
        campaignId,
        query(TERM),
        10,
        0,
        WRITER,
      );

      const snippet = found.candidates[0]!.snippet;
      const text = searchSnippetText(snippet);
      expect(text).toContain(`${TERM} Keeper met Hessa near Old rumours`);
      // A lone bracket is prose, not a link, and stays.
      expect(text).toContain("[once");
      expect(text).not.toContain(id);
      expect(snippet).toContainEqual({ text: TERM, matched: true });
    });

    it("yields an empty snippet for a record whose excerpt column is empty", async () => {
      const campaignId = await createCampaign();
      await prisma.entity.create({
        data: {
          id: randomUUID(),
          campaignId,
          type: "npc",
          category: "CHARACTER",
          hiddenFromGraph: false,
          name: `${TERM} nameless`,
          description: null,
        },
      });

      const found = await repository.searchEntities(
        campaignId,
        query(TERM),
        10,
        0,
        WRITER,
      );

      expect(found.candidates[0].snippet).toEqual([]);
    });
  });

  describe("paging within a request", () => {
    async function seedEvents(campaignId: string, count: number) {
      await prisma.event.createMany({
        data: Array.from({ length: count }, (_unused, index) => ({
          id: randomUUID(),
          campaignId,
          title: `${TERM} event`,
          description: `number ${index}`,
          occurredAt: "Day 1",
          sortOrder: index + 1,
        })),
      });
    }

    it("reports hasMore when rows remain past the window", async () => {
      const campaignId = await createCampaign();
      await seedEvents(campaignId, 5);

      const found = await repository.searchEvents(
        campaignId,
        query(TERM),
        3,
        0,
        WRITER,
      );

      expect(found.candidates).toHaveLength(3);
      expect(found.hasMore).toBe(true);
    });

    it("reports no more once the window reaches the end", async () => {
      const campaignId = await createCampaign();
      await seedEvents(campaignId, 3);

      const found = await repository.searchEvents(
        campaignId,
        query(TERM),
        3,
        0,
        WRITER,
      );

      expect(found.candidates).toHaveLength(3);
      expect(found.hasMore).toBe(false);
    });

    it("walks the same total ordering across offsets, with no gaps or repeats", async () => {
      // What the service's refill loop depends on: within one request the
      // ordering is deterministic, so advancing by offset is sound.
      const campaignId = await createCampaign();
      await seedEvents(campaignId, 6);

      const first = await repository.searchEvents(
        campaignId,
        query(TERM),
        2,
        0,
        WRITER,
      );
      const second = await repository.searchEvents(
        campaignId,
        query(TERM),
        2,
        2,
        WRITER,
      );
      const third = await repository.searchEvents(
        campaignId,
        query(TERM),
        2,
        4,
        WRITER,
      );
      const all = await repository.searchEvents(
        campaignId,
        query(TERM),
        6,
        0,
        WRITER,
      );

      const ids = (candidates: (typeof first)["candidates"]) =>
        candidates.map((candidate) => candidate.record.Id.toString());

      expect([
        ...ids(first.candidates),
        ...ids(second.candidates),
        ...ids(third.candidates),
      ]).toEqual(ids(all.candidates));
      expect(new Set(ids(all.candidates)).size).toBe(6);
    });
  });

  describe("visibility cut in the scan", () => {
    it("finds a Player's own low-ranked note at limit 1 however many hidden notes outrank it", async () => {
      // The measurement the cut exists to deny: if hidden rows were scanned,
      // whether this note came back at a given page size would depend on how
      // many of them outrank it.
      const campaignId = await createCampaign();
      const storyteller = await createUser();
      const player = await createUser();
      const other = await createUser();

      await prisma.note.createMany({
        data: Array.from({ length: 30 }, (_, index) => ({
          id: randomUUID(),
          campaignId,
          authorId: storyteller,
          // Title weight 'A' and a dense body: every one outranks the
          // player's single body mention.
          title: `${TERM} prep ${index}`,
          content: `${TERM} ${TERM} ${TERM}`,
          visibility:
            index % 2 === 0 ? ("PRIVATE" as const) : ("TARGETED" as const),
        })),
      });
      const targeted = await prisma.note.findMany({
        where: { campaignId, visibility: "TARGETED" },
        select: { id: true },
      });
      await prisma.noteRecipient.createMany({
        data: targeted.map(({ id }) => ({ noteId: id, userId: other })),
      });
      await prisma.note.create({
        data: {
          id: randomUUID(),
          campaignId,
          authorId: player,
          title: "My own notes",
          content: `somewhere in here: ${TERM}`,
          visibility: "PRIVATE",
        },
      });

      const found = await repository.searchNotes(
        campaignId,
        query(TERM),
        1,
        0,
        playerScope(player),
      );

      expect(titles(found.candidates, (note) => note.Title)).toEqual([
        "My own notes",
      ]);
      expect(found.hasMore).toBe(false);
    });

    it("lets a Storyteller-tier scope through PRIVATE notes and recipient-less handouts, not others' handouts", async () => {
      const campaignId = await createCampaign();
      const author = await createUser();
      const recipient = await createUser();

      await prisma.note.create({
        data: {
          id: randomUUID(),
          campaignId,
          authorId: author,
          title: `${TERM} private`,
          content: "x",
          visibility: "PRIVATE",
        },
      });
      await prisma.note.create({
        data: {
          id: randomUUID(),
          campaignId,
          authorId: author,
          title: `${TERM} orphaned handout`,
          content: "x",
          visibility: "TARGETED",
        },
      });
      await prisma.note.create({
        data: {
          id: randomUUID(),
          campaignId,
          authorId: author,
          title: `${TERM} handout`,
          content: "x",
          visibility: "TARGETED",
          recipients: { create: [{ userId: recipient }] },
        },
      });

      const asWriter = await repository.searchNotes(
        campaignId,
        query(TERM),
        10,
        0,
        WRITER,
      );
      expect(titles(asWriter.candidates, (note) => note.Title).sort()).toEqual([
        `${TERM} orphaned handout`,
        `${TERM} private`,
      ]);

      const asRecipient = await repository.searchNotes(
        campaignId,
        query(TERM),
        10,
        0,
        playerScope(recipient),
      );
      expect(titles(asRecipient.candidates, (note) => note.Title)).toEqual([
        `${TERM} handout`,
      ]);
    });

    it("cuts entities, events, sessions and chat to what a Player may read", async () => {
      const campaignId = await createCampaign();
      const player = await createUser();
      const author = await createUser();

      await prisma.entity.createMany({
        data: [
          {
            visibility: "PUBLIC" as const,
            name: `${TERM} public`,
            ownerUserId: null,
          },
          {
            visibility: "STORYTELLER" as const,
            name: `${TERM} hidden`,
            ownerUserId: null,
          },
          {
            visibility: "PRIVATE" as const,
            name: `${TERM} my pc`,
            ownerUserId: player,
            isPlayerCharacter: true,
          },
        ].map((row) => ({
          id: randomUUID(),
          campaignId,
          type: "npc",
          category: "CHARACTER" as const,
          hiddenFromGraph: false,
          description: "",
          ...row,
        })),
      });
      await prisma.event.createMany({
        data: (["PUBLIC", "STORYTELLER"] as const).map((visibility, index) => ({
          id: randomUUID(),
          campaignId,
          title: `${TERM} ${visibility}`,
          occurredAt: "Day 1",
          sortOrder: index + 1,
          visibility,
        })),
      });
      const attended = randomUUID();
      await prisma.session.createMany({
        data: [
          { id: randomUUID(), sessionNumber: 1, visibility: "PUBLIC" as const },
          {
            id: randomUUID(),
            sessionNumber: 2,
            visibility: "PRIVATE" as const,
          },
          { id: attended, sessionNumber: 3, visibility: "PRIVATE" as const },
        ].map((row) => ({
          ...row,
          campaignId,
          date: new Date("2026-01-01"),
          summary: `${TERM} session ${row.sessionNumber}`,
        })),
      });
      await prisma.sessionAttendee.create({
        data: { sessionId: attended, userId: player },
      });
      await prisma.chatMessage.createMany({
        data: (["PARTY", "STORYTELLER", "WHISPER"] as const).map(
          (visibility) => ({
            id: randomUUID(),
            campaignId,
            authorUserId: author,
            body: `${TERM} ${visibility}`,
            visibility,
          }),
        ),
      });

      const scope = playerScope(player);
      const entities = await repository.searchEntities(
        campaignId,
        query(TERM),
        10,
        0,
        scope,
      );
      expect(titles(entities.candidates, (e) => e.Name).sort()).toEqual([
        `${TERM} my pc`,
        `${TERM} public`,
      ]);
      const events = await repository.searchEvents(
        campaignId,
        query(TERM),
        10,
        0,
        scope,
      );
      expect(titles(events.candidates, (e) => e.Title)).toEqual([
        `${TERM} PUBLIC`,
      ]);
      const sessions = await repository.searchSessions(
        campaignId,
        query(TERM),
        10,
        0,
        scope,
      );
      expect(
        sessions.candidates.map((c) => c.record.session.SessionNumber).sort(),
      ).toEqual([1, 3]);
      const chat = await repository.searchChatMessages(
        campaignId,
        query(TERM),
        10,
        0,
        scope,
      );
      expect(chat.candidates.map((c) => c.record.Body)).toEqual([
        `${TERM} PARTY`,
      ]);

      // The Storyteller channel opens to the tier; a whisper to others still
      // does not.
      const writerChat = await repository.searchChatMessages(
        campaignId,
        query(TERM),
        10,
        0,
        WRITER,
      );
      expect(writerChat.candidates.map((c) => c.record.Body).sort()).toEqual([
        `${TERM} PARTY`,
        `${TERM} STORYTELLER`,
      ]);
    });
  });

  describe("URLs and paths", () => {
    it("finds a note by a pasted URL and by a file path", async () => {
      const campaignId = await createCampaign();
      const authorId = await createUser();
      await prisma.note.create({
        data: {
          id: randomUUID(),
          campaignId,
          authorId,
          title: "Links",
          content:
            "See https://example.com/some/path and the file /srv/notes/clue.txt",
        },
      });

      for (const text of [
        "https://example.com/some/path",
        "/srv/notes/clue.txt",
      ]) {
        const found = await repository.searchNotes(
          campaignId,
          query(text),
          10,
          0,
          WRITER,
        );
        expect(titles(found.candidates, (note) => note.Title)).toEqual([
          "Links",
        ]);
      }
    });
  });

  describe("words joined by a slash, a hyphen or a plus", () => {
    const CONTENT =
      "An Elf/Human pact, signed in Room-5 on 2026-12-25 for 1d20+7 crowns of well-known coin.";

    async function searchNote(text: string) {
      const campaignId = await createCampaign();
      const authorId = await createUser();
      await prisma.note.create({
        data: {
          id: randomUUID(),
          campaignId,
          authorId,
          title: "Pact",
          content: CONTENT,
        },
      });
      const found = await repository.searchNotes(
        campaignId,
        query(text),
        10,
        0,
        WRITER,
      );
      return found.candidates;
    }

    it.each([
      "human",
      "elf",
      "Elf/Human",
      "hum",
      "5",
      "Room-5",
      "room 5",
      "2026-12-25",
      "7",
      "1d20+7",
      "known",
      "well-known",
    ])("finds the note by %j", async (text) => {
      expect(await searchNote(text)).toHaveLength(1);
    });

    it("marks the joined word in an excerpt that quotes the text as written", async () => {
      const [{ snippet }] = await searchNote("human");

      expect(
        snippet.filter((part) => part.matched).map((part) => part.text),
      ).toEqual(["Human"]);
      expect(snippet.map((part) => part.text).join("")).toContain(
        "Human pact, signed in Room-5 on 2026-12-25 for 1d20+7",
      );
    });

    it("counts a word once when ranking, joined or not", async () => {
      const campaignId = await createCampaign();
      const id = randomUUID();
      await prisma.entity.create({
        data: {
          id,
          campaignId,
          type: "npc",
          category: "CHARACTER",
          hiddenFromGraph: false,
          name: "Harrow",
        },
      });
      const [row] = await prisma.$queryRaw<{ vector: string }[]>`
        SELECT "searchVector"::text AS vector FROM "Entity" WHERE "id" = ${id}`;

      expect(row.vector).toBe("'harrow':1A");
    });
  });

  describe("query handling", () => {
    it("prefix-matches the final token", async () => {
      const campaignId = await createCampaign();
      await prisma.entity.create({
        data: {
          id: randomUUID(),
          campaignId,
          type: "npc",
          category: "CHARACTER",
          hiddenFromGraph: false,
          name: `${TERM} Innkeeper`,
        },
      });

      const found = await repository.searchEntities(
        campaignId,
        query(TERM.slice(0, 5)),
        10,
        0,
        WRITER,
      );

      expect(found.candidates).toHaveLength(1);
    });

    it("finds words the parser indexed whole — hosts, emails, files, decimals", async () => {
      const campaignId = await createCampaign();
      await prisma.entity.create({
        data: {
          id: randomUUID(),
          campaignId,
          type: "npc",
          category: "CHARACTER",
          hiddenFromGraph: false,
          name: `${TERM} Archivist`,
          description:
            "Writes from marcus@harrow.org, keeps harrow.com, reads tome.pdf at 3.5 per page.",
        },
      });

      for (const text of [
        "harrow.com",
        "marcus@harrow.org",
        "tome.pdf",
        "3.5",
        // Mid-typing, the final compound is still a prefix.
        "harrow.co",
      ]) {
        const found = await repository.searchEntities(
          campaignId,
          query(text),
          10,
          0,
          WRITER,
        );
        expect(found.candidates, text).toHaveLength(1);
      }
    });

    it("requires every token to match", async () => {
      const campaignId = await createCampaign();
      await prisma.entity.createMany({
        data: [
          {
            id: randomUUID(),
            campaignId,
            type: "npc",
            category: "CHARACTER",
            hiddenFromGraph: false,
            name: `${TERM} Innkeeper`,
          },
          {
            id: randomUUID(),
            campaignId,
            type: "npc",
            category: "CHARACTER",
            hiddenFromGraph: false,
            name: `${TERM} Raider`,
          },
        ],
      });

      const found = await repository.searchEntities(
        campaignId,
        query(`${TERM} innkeeper`),
        10,
        0,
        WRITER,
      );

      expect(titles(found.candidates, (entity) => entity.Name)).toEqual([
        `${TERM} Innkeeper`,
      ]);
    });

    it("survives a query made entirely of tsquery operators", async () => {
      // to_tsquery would raise a syntax error on any of these characters.
      // SearchQuery strips them, so the worst case is a search for nothing.
      const campaignId = await createCampaign();

      await expect(
        repository.searchEntities(
          campaignId,
          query(`${TERM} & (evil) | !x <-> y:*`),
          10,
          0,
          WRITER,
        ),
      ).resolves.toMatchObject({ candidates: [], hasMore: false });
    });

    it("matches accented text", async () => {
      const campaignId = await createCampaign();
      await prisma.entity.create({
        data: {
          id: randomUUID(),
          campaignId,
          type: "item",
          category: "ITEM",
          name: "A máscara veneziana",
        },
      });

      const found = await repository.searchEntities(
        campaignId,
        query("máscara"),
        10,
        0,
        WRITER,
      );

      expect(found.candidates).toHaveLength(1);
    });
  });
});

describe("PrismaSearchRepository cost bounds", () => {
  it("still finds and excerpts a match early in a very long note", async () => {
    const campaignId = await createCampaign();
    const authorId = await createUser();
    await prisma.note.create({
      data: {
        id: randomUUID(),
        campaignId,
        authorId,
        title: "Longwinded",
        // Far past HEADLINE_SOURCE_CHARS: the excerpt is built from a prefix.
        content: `The ${TERM} archive. ${"filler words go here. ".repeat(4000)}`,
        visibility: "SHARED",
      },
    });

    const found = await repository.searchNotes(
      campaignId,
      query(TERM),
      10,
      0,
      WRITER,
    );

    expect(found.candidates).toHaveLength(1);
    expect(searchSnippetText(found.candidates[0]!.snippet)).toContain(TERM);
  });

  it("excerpts a note full of unclosed wiki links within the timeout", async () => {
    const campaignId = await createCampaign();
    const authorId = await createUser();
    await prisma.note.create({
      data: {
        id: randomUUID(),
        campaignId,
        authorId,
        title: "Brackets",
        content: `The ${TERM} archive. ${"[[a|entity:".repeat(9_000)}`,
        visibility: "SHARED",
      },
    });

    const found = await repository.searchNotes(
      campaignId,
      query(TERM),
      10,
      0,
      WRITER,
    );

    expect(searchSnippetText(found.candidates[0]!.snippet)).toContain(TERM);
  });

  it("leaves no statement_timeout behind on the pooled connection", async () => {
    const campaignId = await createCampaign();
    await repository.searchEntities(campaignId, query(TERM), 10, 0, WRITER);

    const rows = await prisma.$queryRaw<{ statement_timeout: string }[]>`
      SHOW statement_timeout
    `;
    expect(rows[0]!.statement_timeout).toBe("0");
  });

  it("treats a timed-out statement and a timed-out transaction alike", () => {
    expect(isStatementTimeout({ meta: { code: "57014" } })).toBe(true);
    expect(isStatementTimeout({ code: "P2028" })).toBe(true);
    expect(
      isStatementTimeout(
        new Error("canceling statement due to statement timeout"),
      ),
    ).toBe(true);
    expect(isStatementTimeout({ code: "P2002" })).toBe(false);
    expect(isStatementTimeout(null)).toBe(false);
  });
});
