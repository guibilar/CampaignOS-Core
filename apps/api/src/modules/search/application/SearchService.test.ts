import { describe, expect, it, vi } from "vitest";
import {
  ChatMessage,
  ChatMessageId,
  ChatMessageVisibility,
  Entity,
  EntityCategory,
  EntityId,
  EntityVisibility,
  Event,
  EventId,
  EventVisibility,
  Note,
  NoteId,
  NoteVisibility,
  SearchResultType,
  Session,
  SessionId,
  SessionStatus,
  SessionVisibility,
  UserId,
} from "@campaignos/domain";
import type {
  CampaignRole,
  SearchCandidate,
  SearchCandidatePage,
  SearchRepository,
  SessionSearchRecord,
} from "@campaignos/domain";

import { SEARCH_DEADLINE_MS, SearchService } from "./SearchService";

const CAMPAIGN = "campaign-1";
const STORYTELLER = "user-storyteller";
const PLAYER = "user-player";
const OTHER = "user-other";

function viewer(userId: string, role: CampaignRole) {
  return { userId, role };
}

function candidate<T>(record: T, rank = 1): SearchCandidate<T> {
  return { record, rank, snippet: [{ text: "excerpt", matched: false }] };
}

function page<T>(
  candidates: SearchCandidate<T>[],
  hasMore = false,
): SearchCandidatePage<T> {
  return { candidates, hasMore };
}

const empty = page([]);

/**
 * A repository that answers every type with nothing, so each test only has to
 * describe the one content type it is about.
 */
function makeRepository(
  overrides: Partial<SearchRepository> = {},
): SearchRepository {
  return {
    searchEntities: vi.fn().mockResolvedValue(empty),
    searchNotes: vi.fn().mockResolvedValue(empty),
    searchEvents: vi.fn().mockResolvedValue(empty),
    searchSessions: vi.fn().mockResolvedValue(empty),
    searchChatMessages: vi.fn().mockResolvedValue(empty),
    ...overrides,
  };
}

function group(
  results: { groups: { type: SearchResultType }[] },
  type: SearchResultType,
) {
  const found = results.groups.find((candidate) => candidate.type === type);
  if (!found) {
    throw new Error(`no ${type} group in results`);
  }
  return found;
}

// --- fixtures ---------------------------------------------------------------

function entity(
  name: string,
  visibility: EntityVisibility,
  ownerUserId: string | null = null,
): Entity {
  return Entity.rehydrate({
    id: EntityId.fromString(`entity-${name}`),
    campaignId: CAMPAIGN,
    type: "npc",
    category: EntityCategory.CHARACTER,
    name,
    description: null,
    icon: null,
    image: null,
    color: null,
    extensionValues: {},
    sheetPublic: false,
    visibility,
    isPlayerCharacter: ownerUserId !== null,
    hiddenFromGraph: false,
    ownerUserId,
    createdAt: new Date("2026-01-01"),
    updatedAt: new Date("2026-01-02"),
    deletedAt: null,
  });
}

function note(
  title: string,
  visibility: NoteVisibility,
  authorId = STORYTELLER,
  recipientIds: string[] = [],
): Note {
  return Note.rehydrate({
    id: NoteId.fromString(`note-${title}`),
    campaignId: CAMPAIGN,
    authorId: UserId.fromString(authorId),
    title,
    content: "body",
    parentNoteId: null,
    visibility,
    recipientIds: recipientIds.map((id) => UserId.fromString(id)),
    createdAt: new Date("2026-01-01"),
    updatedAt: new Date("2026-01-02"),
    deletedAt: null,
  });
}

function event(title: string, visibility: EventVisibility): Event {
  return Event.rehydrate({
    id: EventId.fromString(`event-${title}`),
    campaignId: CAMPAIGN,
    sessionId: null,
    title,
    description: null,
    occurredAt: "Day 14",
    visibility,
    sortOrder: 1,
    image: null,
    createdAt: new Date("2026-01-01"),
    updatedAt: new Date("2026-01-02"),
  });
}

function session(
  sessionNumber: number,
  visibility: SessionVisibility,
  attendeeUserIds: string[] = [],
): SessionSearchRecord {
  return {
    session: Session.rehydrate({
      id: SessionId.fromString(`session-${sessionNumber}`),
      campaignId: CAMPAIGN,
      sessionNumber,
      date: new Date("2026-01-05"),
      summary: "summary",
      status: SessionStatus.NEW,
      visibility,
      createdAt: new Date("2026-01-01"),
      updatedAt: new Date("2026-01-02"),
    }),
    attendeeUserIds,
  };
}

function message(
  body: string,
  visibility: ChatMessageVisibility,
  authorUserId = STORYTELLER,
  recipientUserIds: string[] = [],
): ChatMessage {
  return ChatMessage.rehydrate({
    id: ChatMessageId.fromString(`message-${body}`),
    campaignId: CAMPAIGN,
    authorUserId,
    body,
    visibility,
    recipientUserIds,
    createdAt: new Date("2026-01-03"),
  });
}

// --- tests ------------------------------------------------------------------

describe("SearchService", () => {
  describe("empty queries", () => {
    it("returns empty groups without touching the repository", async () => {
      const repository = makeRepository();
      const results = await new SearchService(repository).search(
        CAMPAIGN,
        "",
        viewer(STORYTELLER, "OWNER"),
      );

      expect(results.totalCount).toBe(0);
      expect(results.groups).toHaveLength(5);
      expect(results.groups.every((entry) => entry.hits.length === 0)).toBe(
        true,
      );
      expect(repository.searchNotes).not.toHaveBeenCalled();
    });

    it("treats a punctuation-only query as empty", async () => {
      // Every character here is a tsquery operator. Reaching the database
      // with it would be a syntax error, not a search.
      const repository = makeRepository();
      const results = await new SearchService(repository).search(
        CAMPAIGN,
        "&|!()<->:*",
        viewer(STORYTELLER, "OWNER"),
      );

      expect(results.totalCount).toBe(0);
      expect(repository.searchEntities).not.toHaveBeenCalled();
    });

    it("refuses an over-long raw query", async () => {
      const repository = makeRepository();

      await expect(
        new SearchService(repository).search(
          CAMPAIGN,
          "word ".repeat(300),
          viewer(STORYTELLER, "OWNER"),
        ),
      ).rejects.toThrow("cannot exceed 1000 characters");
      expect(repository.searchEntities).not.toHaveBeenCalled();
    });

    it("echoes the raw query back", async () => {
      const results = await new SearchService(makeRepository()).search(
        CAMPAIGN,
        "  ",
        viewer(STORYTELLER, "OWNER"),
      );

      expect(results.query).toBe("  ");
    });
  });

  describe("type selection", () => {
    it("searches every type by default", async () => {
      const repository = makeRepository();
      await new SearchService(repository).search(
        CAMPAIGN,
        "cult",
        viewer(STORYTELLER, "OWNER"),
      );

      expect(repository.searchEntities).toHaveBeenCalled();
      expect(repository.searchNotes).toHaveBeenCalled();
      expect(repository.searchEvents).toHaveBeenCalled();
      expect(repository.searchSessions).toHaveBeenCalled();
      expect(repository.searchChatMessages).toHaveBeenCalled();
    });

    it("searches only the requested types", async () => {
      const repository = makeRepository();
      const results = await new SearchService(repository).search(
        CAMPAIGN,
        "cult",
        viewer(STORYTELLER, "OWNER"),
        { types: [SearchResultType.NOTE] },
      );

      expect(results.groups.map((entry) => entry.type)).toEqual([
        SearchResultType.NOTE,
      ]);
      expect(repository.searchNotes).toHaveBeenCalled();
      expect(repository.searchEntities).not.toHaveBeenCalled();
    });

    it("treats an empty type list as 'all types'", async () => {
      const repository = makeRepository();
      const results = await new SearchService(repository).search(
        CAMPAIGN,
        "cult",
        viewer(STORYTELLER, "OWNER"),
        { types: [] },
      );

      expect(results.groups).toHaveLength(5);
    });

    it("returns groups in a fixed order whatever order was requested", async () => {
      const results = await new SearchService(makeRepository()).search(
        CAMPAIGN,
        "cult",
        viewer(STORYTELLER, "OWNER"),
        {
          types: [
            SearchResultType.CHAT_MESSAGE,
            SearchResultType.ENTITY,
            SearchResultType.CHAT_MESSAGE,
          ],
        },
      );

      expect(results.groups.map((entry) => entry.type)).toEqual([
        SearchResultType.ENTITY,
        SearchResultType.CHAT_MESSAGE,
      ]);
    });
  });

  describe("connection use", () => {
    it("searches the types one at a time, so one search holds one connection", async () => {
      let active = 0;
      let peak = 0;
      const slow = () =>
        vi.fn().mockImplementation(async () => {
          active += 1;
          peak = Math.max(peak, active);
          await new Promise((resolve) => setTimeout(resolve, 5));
          active -= 1;
          return empty;
        });
      const repository = makeRepository({
        searchEntities: slow(),
        searchNotes: slow(),
        searchEvents: slow(),
        searchSessions: slow(),
        searchChatMessages: slow(),
      });

      await new SearchService(repository).search(
        CAMPAIGN,
        "cult",
        viewer(STORYTELLER, "OWNER"),
      );

      expect(peak).toBe(1);
    });
  });

  describe("overall deadline", () => {
    // Each ranking query has its own cap, but five types of up to four refill
    // rounds each, run one after another, held a request for about a minute.
    it("stops issuing queries once the whole search has run past its deadline", async () => {
      let clock = 0;
      const repository = makeRepository({
        searchEntities: vi.fn().mockImplementation(async () => {
          clock += SEARCH_DEADLINE_MS / 2 + 1;
          return empty;
        }),
        searchNotes: vi.fn().mockImplementation(async () => {
          clock += SEARCH_DEADLINE_MS / 2 + 1;
          return empty;
        }),
      });

      await expect(
        new SearchService(repository, () => clock).search(
          CAMPAIGN,
          "cult",
          viewer(STORYTELLER, "OWNER"),
        ),
      ).rejects.toThrow(/took too long/);

      expect(repository.searchEntities).toHaveBeenCalledTimes(1);
      expect(repository.searchNotes).toHaveBeenCalledTimes(1);
      expect(repository.searchEvents).not.toHaveBeenCalled();
    });

    it("counts refill rounds against the same deadline", async () => {
      let clock = 0;
      const hidden = candidate(entity("secret", EntityVisibility.STORYTELLER));
      const repository = makeRepository({
        searchEntities: vi.fn().mockImplementation(async () => {
          clock += SEARCH_DEADLINE_MS / 3;
          return page([hidden], true);
        }),
      });

      await expect(
        new SearchService(repository, () => clock).search(
          CAMPAIGN,
          "cult",
          viewer(PLAYER, "PLAYER"),
          { types: [SearchResultType.ENTITY] },
        ),
      ).rejects.toThrow(/took too long/);

      expect(repository.searchEntities).toHaveBeenCalledTimes(3);
    });

    it("finishes normally inside the deadline", async () => {
      const results = await new SearchService(makeRepository(), () => 0).search(
        CAMPAIGN,
        "cult",
        viewer(STORYTELLER, "OWNER"),
      );
      expect(results.totalCount).toBe(0);
    });
  });

  describe("limits", () => {
    it("asks the repository for one row past the clamped limit", async () => {
      // The repository cuts visibility in SQL, so the scan walks readable
      // rows only and its size can't be used to count hidden ones; one past
      // the limit is all a page needs to tell full from overflowing.
      for (const [limit, expected] of [
        [1, 2],
        [5, 6],
        [50, 51],
        [5000, 51],
        [0, 2],
      ] as const) {
        const repository = makeRepository();
        await new SearchService(repository).search(
          CAMPAIGN,
          "cult",
          viewer(STORYTELLER, "OWNER"),
          { limit },
        );

        expect(repository.searchNotes).toHaveBeenCalledWith(
          CAMPAIGN,
          expect.anything(),
          expected,
          0,
          expect.anything(),
        );
      }
    });

    it("hands the repository the viewer's scope", async () => {
      const repository = makeRepository();
      await new SearchService(repository).search(
        CAMPAIGN,
        "cult",
        viewer(PLAYER, "PLAYER"),
      );
      expect(repository.searchNotes).toHaveBeenCalledWith(
        CAMPAIGN,
        expect.anything(),
        11,
        0,
        { viewerUserId: PLAYER, storytellerTier: false },
      );

      const writer = makeRepository();
      await new SearchService(writer).search(
        CAMPAIGN,
        "cult",
        viewer(STORYTELLER, "CO_STORYTELLER"),
      );
      expect(writer.searchChatMessages).toHaveBeenCalledWith(
        CAMPAIGN,
        expect.anything(),
        11,
        0,
        { viewerUserId: STORYTELLER, storytellerTier: true },
      );
    });

    it("still caps each group at the clamped limit", async () => {
      const searchNotes = vi.fn().mockResolvedValue(
        page(
          Array.from({ length: 6 }, (_, index) =>
            candidate(note(`shared-${index}`, NoteVisibility.SHARED)),
          ),
          false,
        ),
      );

      const results = await new SearchService(
        makeRepository({ searchNotes }),
      ).search(CAMPAIGN, "cult", viewer(PLAYER, "PLAYER"), { limit: 0 });

      expect(group(results, SearchResultType.NOTE).hits).toHaveLength(1);
      expect(group(results, SearchResultType.NOTE).hasMore).toBe(true);
    });

    it("trims the surplus hit off the page and reports it as hasMore", async () => {
      const repository = makeRepository({
        searchEvents: vi
          .fn()
          .mockResolvedValue(
            page([
              candidate(event("a", EventVisibility.PUBLIC)),
              candidate(event("b", EventVisibility.PUBLIC)),
              candidate(event("c", EventVisibility.PUBLIC)),
            ]),
          ),
      });

      const results = await new SearchService(repository).search(
        CAMPAIGN,
        "cult",
        viewer(STORYTELLER, "OWNER"),
        { limit: 2 },
      );

      const events = group(results, SearchResultType.EVENT);
      expect(events.hits).toHaveLength(2);
      expect(events.hasMore).toBe(true);
      expect(results.totalCount).toBe(2);
    });
  });

  describe("visibility", () => {
    it("hides a Storyteller-only entity from a player", async () => {
      const repository = makeRepository({
        searchEntities: vi
          .fn()
          .mockResolvedValue(
            page([
              candidate(entity("public", EntityVisibility.PUBLIC)),
              candidate(entity("secret", EntityVisibility.STORYTELLER)),
            ]),
          ),
      });
      const service = new SearchService(repository);

      const keeper = await service.search(
        CAMPAIGN,
        "cult",
        viewer(STORYTELLER, "OWNER"),
      );
      const player = await service.search(
        CAMPAIGN,
        "cult",
        viewer(PLAYER, "PLAYER"),
      );

      expect(
        group(keeper, SearchResultType.ENTITY).hits.map((hit) => hit.title),
      ).toEqual(["public", "secret"]);
      expect(
        group(player, SearchResultType.ENTITY).hits.map((hit) => hit.title),
      ).toEqual(["public"]);
    });

    it("surfaces a player's own PC even when its visibility would hide it", async () => {
      // canViewEntity's ownership branch. A player must never lose their own
      // character, whatever the Storyteller set on it.
      const repository = makeRepository({
        searchEntities: vi
          .fn()
          .mockResolvedValue(
            page([candidate(entity("mine", EntityVisibility.PRIVATE, PLAYER))]),
          ),
      });
      const service = new SearchService(repository);

      const owner = await service.search(
        CAMPAIGN,
        "cult",
        viewer(PLAYER, "PLAYER"),
      );
      const stranger = await service.search(
        CAMPAIGN,
        "cult",
        viewer(OTHER, "PLAYER"),
      );

      expect(group(owner, SearchResultType.ENTITY).hits).toHaveLength(1);
      expect(group(stranger, SearchResultType.ENTITY).hits).toHaveLength(0);
    });

    it("gives a targeted note to its recipient and nobody else", async () => {
      const repository = makeRepository({
        searchNotes: vi
          .fn()
          .mockResolvedValue(
            page([
              candidate(note("shared", NoteVisibility.SHARED)),
              candidate(note("prep", NoteVisibility.PRIVATE)),
              candidate(
                note("handout", NoteVisibility.TARGETED, STORYTELLER, [PLAYER]),
              ),
            ]),
          ),
      });
      const service = new SearchService(repository);

      const recipient = await service.search(
        CAMPAIGN,
        "cult",
        viewer(PLAYER, "PLAYER"),
      );
      const stranger = await service.search(
        CAMPAIGN,
        "cult",
        viewer(OTHER, "PLAYER"),
      );

      expect(
        group(recipient, SearchResultType.NOTE).hits.map((hit) => hit.title),
      ).toEqual(["shared", "handout"]);
      expect(
        group(stranger, SearchResultType.NOTE).hits.map((hit) => hit.title),
      ).toEqual(["shared"]);
    });

    it("gives a private session to an attendee and nobody else", async () => {
      const repository = makeRepository({
        searchSessions: vi
          .fn()
          .mockResolvedValue(
            page([
              candidate(session(1, SessionVisibility.PUBLIC)),
              candidate(session(2, SessionVisibility.PRIVATE, [PLAYER])),
            ]),
          ),
      });
      const service = new SearchService(repository);

      const attendee = await service.search(
        CAMPAIGN,
        "cult",
        viewer(PLAYER, "PLAYER"),
      );
      const absentee = await service.search(
        CAMPAIGN,
        "cult",
        viewer(OTHER, "PLAYER"),
      );

      expect(
        group(attendee, SearchResultType.SESSION).hits.map((hit) => hit.title),
      ).toEqual(["Session 1", "Session 2"]);
      expect(
        group(absentee, SearchResultType.SESSION).hits.map((hit) => hit.title),
      ).toEqual(["Session 1"]);
    });

    it("keeps a whisper between its author and its recipients", async () => {
      const repository = makeRepository({
        searchChatMessages: vi
          .fn()
          .mockResolvedValue(
            page([
              candidate(message("party", ChatMessageVisibility.PARTY)),
              candidate(message("keeper", ChatMessageVisibility.STORYTELLER)),
              candidate(
                message("whisper", ChatMessageVisibility.WHISPER, OTHER, [
                  PLAYER,
                ]),
              ),
            ]),
          ),
      });
      const service = new SearchService(repository);

      const recipient = await service.search(
        CAMPAIGN,
        "cult",
        viewer(PLAYER, "PLAYER"),
      );
      // A Storyteller-tier role gets no override on a whisper — see
      // canViewChatMessage.
      const keeper = await service.search(
        CAMPAIGN,
        "cult",
        viewer(STORYTELLER, "OWNER"),
      );

      expect(group(recipient, SearchResultType.CHAT_MESSAGE).hits).toHaveLength(
        2,
      );
      expect(group(keeper, SearchResultType.CHAT_MESSAGE).hits).toHaveLength(2);
    });

    it("hides a Storyteller-only event from a player", async () => {
      const repository = makeRepository({
        searchEvents: vi
          .fn()
          .mockResolvedValue(
            page([
              candidate(event("public", EventVisibility.PUBLIC)),
              candidate(event("secret", EventVisibility.STORYTELLER)),
            ]),
          ),
      });

      const results = await new SearchService(repository).search(
        CAMPAIGN,
        "cult",
        viewer(PLAYER, "PLAYER"),
      );

      expect(
        group(results, SearchResultType.EVENT).hits.map((hit) => hit.title),
      ).toEqual(["public"]);
    });
  });

  describe("the result count cannot be used to infer hidden rows", () => {
    it("reports hasMore false when every extra row was filtered out", async () => {
      // The whole attack in one test. Nine of these ten notes are the
      // Storyteller's; the repository truthfully reports that more rows
      // remain. If any of that reached the response, a player asking for one
      // note and being told "there are more" would have learned that the
      // campaign holds prep matching their query.
      const first = page(
        [
          candidate(note("shared", NoteVisibility.SHARED)),
          ...Array.from({ length: 9 }, (_unused, index) =>
            candidate(note(`prep-${index}`, NoteVisibility.PRIVATE)),
          ),
        ],
        true,
      );
      const repository = makeRepository({
        searchNotes: vi
          .fn()
          .mockImplementation(
            async (
              _campaignId: string,
              _query: unknown,
              _take: number,
              skip: number,
            ) => (skip === 0 ? first : empty),
          ),
      });

      const results = await new SearchService(repository).search(
        CAMPAIGN,
        "ritual",
        viewer(PLAYER, "PLAYER"),
        { limit: 1 },
      );

      const notes = group(results, SearchResultType.NOTE);
      expect(notes.hits.map((hit) => hit.title)).toEqual(["shared"]);
      expect(notes.hasMore).toBe(false);
      expect(results.totalCount).toBe(1);
    });

    it("counts only visible hits in totalCount", async () => {
      const repository = makeRepository({
        searchEntities: vi
          .fn()
          .mockResolvedValue(
            page([
              candidate(entity("public", EntityVisibility.PUBLIC)),
              candidate(entity("secret", EntityVisibility.STORYTELLER)),
            ]),
          ),
        searchEvents: vi
          .fn()
          .mockResolvedValue(
            page([candidate(event("secret", EventVisibility.STORYTELLER))]),
          ),
      });

      const results = await new SearchService(repository).search(
        CAMPAIGN,
        "cult",
        viewer(PLAYER, "PLAYER"),
      );

      expect(results.totalCount).toBe(1);
    });

    it("gives a player a strict subset of what the Storyteller sees", async () => {
      // The property the whole feature rests on, asserted across all five
      // types at once rather than per type.
      const repository = makeRepository({
        searchEntities: vi
          .fn()
          .mockResolvedValue(
            page([
              candidate(entity("e-public", EntityVisibility.PUBLIC)),
              candidate(entity("e-secret", EntityVisibility.STORYTELLER)),
            ]),
          ),
        searchNotes: vi
          .fn()
          .mockResolvedValue(
            page([
              candidate(note("n-shared", NoteVisibility.SHARED)),
              candidate(note("n-prep", NoteVisibility.PRIVATE)),
            ]),
          ),
        searchEvents: vi
          .fn()
          .mockResolvedValue(
            page([
              candidate(event("ev-public", EventVisibility.PUBLIC)),
              candidate(event("ev-secret", EventVisibility.STORYTELLER)),
            ]),
          ),
        searchSessions: vi
          .fn()
          .mockResolvedValue(
            page([
              candidate(session(1, SessionVisibility.PUBLIC)),
              candidate(session(2, SessionVisibility.PRIVATE)),
            ]),
          ),
        searchChatMessages: vi
          .fn()
          .mockResolvedValue(
            page([
              candidate(message("c-party", ChatMessageVisibility.PARTY)),
              candidate(message("c-keeper", ChatMessageVisibility.STORYTELLER)),
            ]),
          ),
      });
      const service = new SearchService(repository);

      const ids = (results: Awaited<ReturnType<typeof service.search>>) =>
        results.groups.flatMap((entry) =>
          entry.hits.map((hit) => `${hit.type}:${hit.id}`),
        );

      const keeperIds = ids(
        await service.search(CAMPAIGN, "cult", viewer(STORYTELLER, "OWNER")),
      );
      const playerIds = ids(
        await service.search(CAMPAIGN, "cult", viewer(OTHER, "PLAYER")),
      );

      expect(playerIds.length).toBeLessThan(keeperIds.length);
      for (const id of playerIds) {
        expect(keeperIds).toContain(id);
      }
    });
  });

  describe("the refill loop", () => {
    it("reads further pages when filtering emptied the first", async () => {
      const searchNotes = vi
        .fn()
        .mockResolvedValueOnce(
          page([candidate(note("prep-1", NoteVisibility.PRIVATE))], true),
        )
        .mockResolvedValueOnce(
          page([candidate(note("prep-2", NoteVisibility.PRIVATE))], true),
        )
        .mockResolvedValueOnce(
          page([candidate(note("shared", NoteVisibility.SHARED))], false),
        );

      const results = await new SearchService(
        makeRepository({ searchNotes }),
      ).search(CAMPAIGN, "ritual", viewer(PLAYER, "PLAYER"), { limit: 1 });

      expect(searchNotes).toHaveBeenCalledTimes(3);
      expect(
        group(results, SearchResultType.NOTE).hits.map((hit) => hit.title),
      ).toEqual(["shared"]);
    });

    it("advances the offset past every row examined, hidden ones included", async () => {
      const searchNotes = vi
        .fn()
        .mockResolvedValueOnce(
          page(
            [
              candidate(note("prep-1", NoteVisibility.PRIVATE)),
              candidate(note("prep-2", NoteVisibility.PRIVATE)),
            ],
            true,
          ),
        )
        .mockResolvedValueOnce(empty);

      await new SearchService(makeRepository({ searchNotes })).search(
        CAMPAIGN,
        "ritual",
        viewer(PLAYER, "PLAYER"),
        { limit: 1 },
      );

      expect(searchNotes).toHaveBeenNthCalledWith(
        1,
        CAMPAIGN,
        expect.anything(),
        2,
        0,
        expect.anything(),
      );
      // Two rows were read, so the next round starts at 2 — not at 1 (the
      // number kept), which would re-examine a row it already rejected and
      // never make progress.
      expect(searchNotes).toHaveBeenNthCalledWith(
        2,
        CAMPAIGN,
        expect.anything(),
        2,
        2,
        expect.anything(),
      );
    });

    it("advances past rows deleted between ranking and loading", async () => {
      // Two rows ranked, one of them gone by the time it was loaded.
      const searchNotes = vi
        .fn()
        .mockResolvedValueOnce({
          ...page([candidate(note("prep-1", NoteVisibility.PRIVATE))], true),
          scanned: 2,
        })
        .mockResolvedValueOnce(empty);

      await new SearchService(makeRepository({ searchNotes })).search(
        CAMPAIGN,
        "ritual",
        viewer(PLAYER, "PLAYER"),
        { limit: 1 },
      );

      // Starting at 1 would re-read a row this round already examined.
      expect(searchNotes).toHaveBeenNthCalledWith(
        2,
        CAMPAIGN,
        expect.anything(),
        2,
        2,
        expect.anything(),
      );
    });

    it("stops at the round bound rather than walking the whole table", async () => {
      const searchNotes = vi
        .fn()
        .mockResolvedValue(
          page([candidate(note("prep", NoteVisibility.PRIVATE))], true),
        );

      const results = await new SearchService(
        makeRepository({ searchNotes }),
      ).search(CAMPAIGN, "ritual", viewer(PLAYER, "PLAYER"), { limit: 1 });

      expect(searchNotes).toHaveBeenCalledTimes(4);
      // Understating rather than leaking: more rows do exist, but none this
      // viewer may read were found, and saying "there are more" would be a
      // statement about the hidden ones.
      expect(group(results, SearchResultType.NOTE).hasMore).toBe(false);
    });

    it("stops early when the repository runs out of rows", async () => {
      const searchNotes = vi
        .fn()
        .mockResolvedValue(
          page([candidate(note("prep", NoteVisibility.PRIVATE))], false),
        );

      await new SearchService(makeRepository({ searchNotes })).search(
        CAMPAIGN,
        "ritual",
        viewer(PLAYER, "PLAYER"),
        { limit: 1 },
      );

      expect(searchNotes).toHaveBeenCalledTimes(1);
    });

    it("stops early once the cap is filled", async () => {
      const searchEvents = vi
        .fn()
        .mockResolvedValue(
          page(
            [
              candidate(event("a", EventVisibility.PUBLIC)),
              candidate(event("b", EventVisibility.PUBLIC)),
            ],
            true,
          ),
        );

      await new SearchService(makeRepository({ searchEvents })).search(
        CAMPAIGN,
        "cult",
        viewer(STORYTELLER, "OWNER"),
        { limit: 1 },
      );

      expect(searchEvents).toHaveBeenCalledTimes(1);
    });
  });

  describe("hit shape", () => {
    it("describes an entity by name and type", async () => {
      const repository = makeRepository({
        searchEntities: vi
          .fn()
          .mockResolvedValue(
            page([candidate(entity("Marcus", EntityVisibility.PUBLIC), 0.75)]),
          ),
      });

      const results = await new SearchService(repository).search(
        CAMPAIGN,
        "marcus",
        viewer(STORYTELLER, "OWNER"),
      );

      expect(group(results, SearchResultType.ENTITY).hits[0]).toEqual({
        type: SearchResultType.ENTITY,
        id: "entity-Marcus",
        campaignId: CAMPAIGN,
        title: "Marcus",
        subtitle: "npc",
        snippet: [{ text: "excerpt", matched: false }],
        rank: 0.75,
        authorUserId: null,
        visibility: EntityVisibility.PUBLIC,
        updatedAt: new Date("2026-01-02"),
      });
    });

    it("labels an event with its in-fiction date, not its creation date", async () => {
      const repository = makeRepository({
        searchEvents: vi
          .fn()
          .mockResolvedValue(
            page([candidate(event("Festival", EventVisibility.PUBLIC))]),
          ),
      });

      const results = await new SearchService(repository).search(
        CAMPAIGN,
        "festival",
        viewer(STORYTELLER, "OWNER"),
      );

      expect(group(results, SearchResultType.EVENT).hits[0].subtitle).toBe(
        "Day 14",
      );
    });

    // The server cannot know the viewer's locale or timezone, so a session's
    // calendar day goes out as a bare yyyy-mm-dd for the client to format. A
    // full UTC-midnight timestamp reads as the previous day west of UTC.
    it("labels a session with its date as a bare calendar day", async () => {
      const repository = makeRepository({
        searchSessions: vi
          .fn()
          .mockResolvedValue(
            page([candidate(session(1, SessionVisibility.PUBLIC))]),
          ),
      });

      const results = await new SearchService(repository).search(
        CAMPAIGN,
        "cult",
        viewer(STORYTELLER, "OWNER"),
      );

      expect(group(results, SearchResultType.SESSION).hits[0].subtitle).toBe(
        "2026-01-05",
      );
    });

    it("gives a chat message no title, and names its author instead", async () => {
      const repository = makeRepository({
        searchChatMessages: vi
          .fn()
          .mockResolvedValue(
            page([
              candidate(
                message("hello", ChatMessageVisibility.PARTY, STORYTELLER),
              ),
            ]),
          ),
      });

      const results = await new SearchService(repository).search(
        CAMPAIGN,
        "hello",
        viewer(STORYTELLER, "OWNER"),
      );

      const hit = group(results, SearchResultType.CHAT_MESSAGE).hits[0];
      expect(hit.title).toBeNull();
      expect(hit.authorUserId).toBe(STORYTELLER);
    });

    it("attributes a note to its author", async () => {
      const repository = makeRepository({
        searchNotes: vi
          .fn()
          .mockResolvedValue(
            page([candidate(note("journal", NoteVisibility.SHARED, PLAYER))]),
          ),
      });

      const results = await new SearchService(repository).search(
        CAMPAIGN,
        "journal",
        viewer(STORYTELLER, "OWNER"),
      );

      expect(group(results, SearchResultType.NOTE).hits[0].authorUserId).toBe(
        PLAYER,
      );
    });

    it("carries the snippet through untouched", async () => {
      const snippet = [
        { text: "the ", matched: false },
        { text: "cult", matched: true },
      ];
      const repository = makeRepository({
        searchEvents: vi.fn().mockResolvedValue(
          page([
            {
              record: event("rite", EventVisibility.PUBLIC),
              rank: 1,
              snippet,
            },
          ]),
        ),
      });

      const results = await new SearchService(repository).search(
        CAMPAIGN,
        "cult",
        viewer(STORYTELLER, "OWNER"),
      );

      expect(group(results, SearchResultType.EVENT).hits[0].snippet).toEqual(
        snippet,
      );
    });
  });
});
