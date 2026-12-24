import { describe, expect, it, vi } from "vitest";
import { UserId, type CampaignMember, type Entity } from "@campaignos/domain";
import { RequestCache } from "./requestCache";
import type { EntityService } from "../modules/entities/application/EntityService";
import type { CampaignMemberService } from "../modules/campaignMembers/application/CampaignMemberService";
import type { NoteService } from "../modules/notes/application/NoteService";
import type { TagService } from "../modules/tags/application/TagService";
import type { SessionService } from "../modules/sessions/application/SessionService";
import type { EventService } from "../modules/events/application/EventService";

function makeEntity(id: string): Entity {
  return { Id: { toString: () => id } } as unknown as Entity;
}

describe("RequestCache", () => {
  describe("findEntity", () => {
    it("only calls the underlying service once for repeated lookups of the same id", async () => {
      const entity = makeEntity("entity-1");
      const findEntity = vi.fn().mockResolvedValue(entity);
      const cache = new RequestCache(
        { findEntity } as unknown as EntityService,
        {} as unknown as CampaignMemberService,
      );

      // A map with 200 pins pointing at the same entity should still cost
      // one query — this is the O(M) instead of O(N) guarantee from KAN-222.
      const results = await Promise.all([
        cache.findEntity("entity-1"),
        cache.findEntity("entity-1"),
        cache.findEntity("entity-1"),
      ]);

      expect(results).toEqual([entity, entity, entity]);
      expect(findEntity).toHaveBeenCalledTimes(1);
    });

    it("calls the underlying service once per distinct id", async () => {
      const findEntity = vi
        .fn()
        .mockImplementation((id: string) => Promise.resolve(makeEntity(id)));
      const cache = new RequestCache(
        { findEntity } as unknown as EntityService,
        {} as unknown as CampaignMemberService,
      );

      await cache.findEntity("entity-1");
      await cache.findEntity("entity-2");
      await cache.findEntity("entity-1");

      expect(findEntity).toHaveBeenCalledTimes(2);
    });

    it("caches a null result so a dangling entityId isn't re-queried", async () => {
      const findEntity = vi.fn().mockResolvedValue(null);
      const cache = new RequestCache(
        { findEntity } as unknown as EntityService,
        {} as unknown as CampaignMemberService,
      );

      await cache.findEntity("entity-1");
      await cache.findEntity("entity-1");

      expect(findEntity).toHaveBeenCalledTimes(1);
    });
  });

  describe("listEntities (paged, viewer-scoped)", () => {
    const viewer = { userId: "user-1", role: "PLAYER" as const };
    const page = { limit: 500 };

    it("only calls the underlying service once per (campaign, viewer, page)", async () => {
      const entities = [makeEntity("entity-1")];
      const listVisibleEntities = vi.fn().mockResolvedValue(entities);
      const service = { listVisibleEntities } as unknown as EntityService;
      const cache = new RequestCache(
        service,
        {} as unknown as CampaignMemberService,
      );

      const results = await Promise.all([
        cache.listEntities(service, "campaign-1", viewer, page),
        cache.listEntities(service, "campaign-1", viewer, page),
      ]);

      expect(results).toEqual([entities, entities]);
      expect(listVisibleEntities).toHaveBeenCalledTimes(1);
      expect(listVisibleEntities).toHaveBeenCalledWith(
        "campaign-1",
        viewer,
        page,
      );
    });

    it("reads again for another campaign, role, or cursor", async () => {
      const listVisibleEntities = vi.fn().mockResolvedValue([]);
      const service = { listVisibleEntities } as unknown as EntityService;
      const cache = new RequestCache(
        service,
        {} as unknown as CampaignMemberService,
      );

      await cache.listEntities(service, "campaign-1", viewer, page);
      await cache.listEntities(service, "campaign-2", viewer, page);
      await cache.listEntities(
        service,
        "campaign-1",
        { ...viewer, role: "STORYTELLER" },
        page,
      );
      await cache.listEntities(service, "campaign-1", viewer, {
        limit: 500,
        afterId: "e-500",
      });

      expect(listVisibleEntities).toHaveBeenCalledTimes(4);
    });
  });

  describe("visibleEntityIds", () => {
    const viewer = { userId: "user-1", role: "PLAYER" as const };

    it("reads once per (campaign, viewer) however many guards ask", async () => {
      const listVisibleEntityIds = vi
        .fn()
        .mockResolvedValue(new Set(["entity-1"]));
      const service = { listVisibleEntityIds } as unknown as EntityService;
      const cache = new RequestCache(
        service,
        {} as unknown as CampaignMemberService,
      );

      await Promise.all(
        Array.from({ length: 100 }, () =>
          cache.visibleEntityIds(service, "campaign-1", viewer),
        ),
      );
      await cache.visibleEntityIds(service, "campaign-2", viewer);
      await cache.visibleEntityIds(service, "campaign-1", {
        ...viewer,
        userId: "user-2",
      });

      expect(listVisibleEntityIds).toHaveBeenCalledTimes(3);
    });
  });

  describe("listEntityTags", () => {
    it("only calls the tag service once for repeated lookups of the same entity", async () => {
      const tags = [{ Id: { toString: () => "tag-1" } }];
      const listEntityTags = vi.fn().mockResolvedValue(tags);
      const tagService = { listEntityTags } as unknown as TagService;
      const cache = new RequestCache(
        {} as unknown as EntityService,
        {} as unknown as CampaignMemberService,
      );

      const results = await Promise.all([
        cache.listEntityTags(tagService, "entity-1"),
        cache.listEntityTags(tagService, "entity-1"),
        cache.listEntityTags(tagService, "entity-1"),
      ]);

      expect(results).toEqual([tags, tags, tags]);
      expect(listEntityTags).toHaveBeenCalledTimes(1);
      expect(listEntityTags).toHaveBeenCalledWith("entity-1");
    });

    it("calls the tag service once per distinct entity", async () => {
      const listEntityTags = vi.fn().mockResolvedValue([]);
      const tagService = { listEntityTags } as unknown as TagService;
      const cache = new RequestCache(
        {} as unknown as EntityService,
        {} as unknown as CampaignMemberService,
      );

      await cache.listEntityTags(tagService, "entity-1");
      await cache.listEntityTags(tagService, "entity-2");
      await cache.listEntityTags(tagService, "entity-1");

      expect(listEntityTags).toHaveBeenCalledTimes(2);
    });

    it("re-reads one entity's tags after forgetEntityTags, leaving others cached", async () => {
      const listEntityTags = vi
        .fn()
        .mockResolvedValueOnce(["before"])
        .mockResolvedValueOnce(["other"])
        .mockResolvedValueOnce(["after"]);
      const tagService = { listEntityTags } as unknown as TagService;
      const cache = new RequestCache(
        {} as unknown as EntityService,
        {} as unknown as CampaignMemberService,
      );

      expect(await cache.listEntityTags(tagService, "entity-1")).toEqual([
        "before",
      ]);
      expect(await cache.listEntityTags(tagService, "entity-2")).toEqual([
        "other",
      ]);
      cache.forgetEntityTags("entity-1");

      expect(await cache.listEntityTags(tagService, "entity-1")).toEqual([
        "after",
      ]);
      expect(await cache.listEntityTags(tagService, "entity-2")).toEqual([
        "other",
      ]);
      expect(listEntityTags).toHaveBeenCalledTimes(3);
    });
  });

  // The four lookups the schema's cycles run through. Unlike the caches above
  // these are not about an N+1 but about re-entry: `backlinks` returns Notes
  // that have `backlinks` of their own, so the same id is reached once per
  // path through the graph rather than once per parent row. The two outbound
  // lookups share one batched link read (listLinksForNotes).
  describe.each(["listLinkedEntities", "listLinkedNotes"] as const)(
    "%s",
    (cacheMethod) => {
      function makeCache() {
        const listLinksForNotes = vi.fn().mockResolvedValue(new Map());
        const noteService = {
          listLinksForNotes,
          findNotes: vi.fn().mockResolvedValue(new Map()),
        } as unknown as NoteService;
        const cache = new RequestCache(
          {} as unknown as EntityService,
          {} as unknown as CampaignMemberService,
        );

        return { listLinksForNotes, noteService, cache };
      }

      it("reads the links once for repeated lookups of the same id", async () => {
        const { listLinksForNotes, noteService, cache } = makeCache();

        await Promise.all([
          cache[cacheMethod](noteService, "note-1"),
          cache[cacheMethod](noteService, "note-1"),
          cache[cacheMethod](noteService, "note-1"),
        ]);

        expect(listLinksForNotes).toHaveBeenCalledTimes(1);
        expect(listLinksForNotes).toHaveBeenCalledWith(["note-1"]);
      });

      it("batches distinct ids asked for together into one read", async () => {
        const { listLinksForNotes, noteService, cache } = makeCache();

        await Promise.all([
          cache[cacheMethod](noteService, "note-1"),
          cache[cacheMethod](noteService, "note-2"),
        ]);
        await cache[cacheMethod](noteService, "note-1");

        expect(listLinksForNotes).toHaveBeenCalledTimes(1);
        expect(listLinksForNotes).toHaveBeenCalledWith(["note-1", "note-2"]);
      });
    },
  );

  // The two backlink lookups are viewer- and page-scoped (visibility is applied
  // inside the query), but still memoized because they sit on the same cycle.
  describe.each([
    ["listNoteBacklinks", "listNoteBacklinks"],
    ["listEntityBacklinks", "listEntityBacklinks"],
  ] as const)("%s", (cacheMethod, serviceMethod) => {
    const viewer = { userId: UserId.create(), role: "PLAYER" as const };
    const page = { limit: 500 };

    function makeCache() {
      const call = vi.fn().mockResolvedValue([]);
      const noteService = { [serviceMethod]: call } as unknown as NoteService;
      const cache = new RequestCache(
        {} as unknown as EntityService,
        {} as unknown as CampaignMemberService,
      );
      return { call, noteService, cache };
    }

    it("reads once per (id, viewer, page) however many paths reach it", async () => {
      const { call, noteService, cache } = makeCache();

      await Promise.all(
        Array.from({ length: 50 }, () =>
          cache[cacheMethod](noteService, "campaign-1", "note-1", viewer, page),
        ),
      );

      expect(call).toHaveBeenCalledTimes(1);
      expect(call).toHaveBeenCalledWith("campaign-1", "note-1", viewer, page);
    });

    it("reads again for another id, role or cursor", async () => {
      const { call, noteService, cache } = makeCache();

      await cache[cacheMethod](
        noteService,
        "campaign-1",
        "note-1",
        viewer,
        page,
      );
      await cache[cacheMethod](
        noteService,
        "campaign-1",
        "note-2",
        viewer,
        page,
      );
      await cache[cacheMethod](
        noteService,
        "campaign-1",
        "note-1",
        { ...viewer, role: "STORYTELLER" },
        page,
      );
      await cache[cacheMethod](noteService, "campaign-1", "note-1", viewer, {
        limit: 500,
        afterId: "n-500",
      });

      expect(call).toHaveBeenCalledTimes(4);
    });
  });

  it("keeps the outbound and inbound note-link lookups in separate maps", async () => {
    const linked = { Id: { toString: () => "note-2" } };
    const listLinksForNotes = vi
      .fn()
      .mockResolvedValue(
        new Map([
          ["note-1", [{ TargetNoteId: "note-2", TargetEntityId: null }]],
        ]),
      );
    const findNotes = vi.fn().mockResolvedValue(new Map([["note-2", linked]]));
    const listNoteBacklinks = vi.fn().mockResolvedValue(["backlinked"]);
    const noteService = {
      listLinksForNotes,
      findNotes,
      listNoteBacklinks,
    } as unknown as NoteService;
    const cache = new RequestCache(
      {} as unknown as EntityService,
      {} as unknown as CampaignMemberService,
    );

    // Same id, different question: outbound links and inbound links are not
    // interchangeable, so sharing a cache key between them would hand back the
    // wrong set entirely.
    await expect(cache.listLinkedNotes(noteService, "note-1")).resolves.toEqual(
      [linked],
    );
    await expect(
      cache.listNoteBacklinks(
        noteService,
        "campaign-1",
        "note-1",
        { userId: UserId.create(), role: "PLAYER" },
        { limit: 500 },
      ),
    ).resolves.toEqual(["backlinked"]);
  });

  /**
   * The campaign-wide root list reads. Aliased root selections are each their
   * own resolver call, so `{ a0: notes(campaignId:"c"){content} … a249: … }`
   * used to issue 250 concurrent reads of up to 500 whole rows apiece. Keyed on
   * the campaign, they collapse to one.
   */
  describe("listSessions", () => {
    const viewer = { userId: UserId.create(), role: "PLAYER" as const };

    function makeCache(result: unknown[] = []) {
      const call = vi.fn().mockResolvedValue(result);
      const service = { listSessions: call } as never;
      const cache = new RequestCache(
        {} as unknown as EntityService,
        {} as unknown as CampaignMemberService,
      );

      return { call, service, cache };
    }

    it("only calls the underlying service once per campaign", async () => {
      const rows = [{ Id: { toString: () => "row-1" } }];
      const { call, service, cache } = makeCache(rows);

      const results = await Promise.all(
        Array.from({ length: 250 }, () =>
          cache.listSessions(service, "campaign-1", viewer),
        ),
      );

      expect(call).toHaveBeenCalledTimes(1);
      expect(call).toHaveBeenCalledWith("campaign-1", viewer);
      results.forEach((result) => expect(result).toEqual(rows));
    });

    it("calls the underlying service once per distinct campaign", async () => {
      const { call, service, cache } = makeCache();

      await cache.listSessions(service, "campaign-1", viewer);
      await cache.listSessions(service, "campaign-2", viewer);
      await cache.listSessions(service, "campaign-1", viewer);

      expect(call).toHaveBeenCalledTimes(2);
    });

    // The list is narrowed to the viewer inside the query, so one viewer's
    // read must never answer another's.
    it("never serves one viewer's list to another", async () => {
      const { call, service, cache } = makeCache();

      await cache.listSessions(service, "campaign-1", viewer);
      await cache.listSessions(service, "campaign-1", {
        userId: UserId.create(),
        role: "PLAYER",
      });

      expect(call).toHaveBeenCalledTimes(2);
    });
  });

  describe("listEvents", () => {
    function makeCache() {
      const call = vi.fn().mockResolvedValue([]);
      const service = { listEvents: call } as never;
      const cache = new RequestCache(
        {} as unknown as EntityService,
        {} as unknown as CampaignMemberService,
      );
      return { call, service, cache };
    }

    it("reads once per (campaign, role) however many aliases", async () => {
      const { call, service, cache } = makeCache();

      await Promise.all(
        Array.from({ length: 250 }, () =>
          cache.listEvents(service, "campaign-1", "PLAYER"),
        ),
      );

      expect(call).toHaveBeenCalledTimes(1);
      expect(call).toHaveBeenCalledWith("campaign-1", "PLAYER");
    });

    // The read is visibility-filtered in the query, so a Player's list must
    // never be served to a Storyteller in the same request, or vice versa.
    it("reads again for another campaign or role", async () => {
      const { call, service, cache } = makeCache();

      await cache.listEvents(service, "campaign-1", "PLAYER");
      await cache.listEvents(service, "campaign-1", "STORYTELLER");
      await cache.listEvents(service, "campaign-2", "PLAYER");
      await cache.listEvents(service, "campaign-1", "PLAYER");

      expect(call).toHaveBeenCalledTimes(3);
    });
  });

  describe.each([
    ["listNotes", "listVisibleNotes"],
    ["listNoteRoots", "listVisibleRoots"],
  ] as const)("%s", (cacheMethod, serviceMethod) => {
    const viewer = { userId: UserId.create(), role: "PLAYER" as const };
    const page = { limit: 500 };

    function makeCache() {
      const call = vi.fn().mockResolvedValue([]);
      const service = { [serviceMethod]: call } as never;
      const cache = new RequestCache(
        {} as unknown as EntityService,
        {} as unknown as CampaignMemberService,
      );
      return { call, service, cache };
    }

    it("reads once per (campaign, viewer, page) however many aliases", async () => {
      const { call, service, cache } = makeCache();

      await Promise.all(
        Array.from({ length: 250 }, () =>
          cache[cacheMethod](service, "campaign-1", viewer, page),
        ),
      );

      expect(call).toHaveBeenCalledTimes(1);
      expect(call).toHaveBeenCalledWith("campaign-1", viewer, page);
    });

    it("reads again for another campaign, role, or page", async () => {
      const { call, service, cache } = makeCache();

      await cache[cacheMethod](service, "campaign-1", viewer, page);
      await cache[cacheMethod](service, "campaign-2", viewer, page);
      await cache[cacheMethod](
        service,
        "campaign-1",
        { ...viewer, role: "STORYTELLER" },
        page,
      );
      await cache[cacheMethod](service, "campaign-1", viewer, {
        limit: 500,
        afterId: "n-500",
      });

      expect(call).toHaveBeenCalledTimes(4);
    });
  });

  describe("listRelationships", () => {
    const viewer = { userId: "user-1", role: "PLAYER" as const };
    const page = { limit: 500 };

    function makeCache() {
      const call = vi.fn().mockResolvedValue([]);
      const service = { listVisibleRelationships: call } as never;
      const cache = new RequestCache(
        {} as unknown as EntityService,
        {} as unknown as CampaignMemberService,
      );
      return { call, service, cache };
    }

    it("reads once per (campaign, viewer, scope, page) however many aliases", async () => {
      const { call, service, cache } = makeCache();

      await Promise.all(
        Array.from({ length: 250 }, () =>
          cache.listRelationships(service, "campaign-1", viewer, page),
        ),
      );

      expect(call).toHaveBeenCalledTimes(1);
      expect(call).toHaveBeenCalledWith("campaign-1", viewer, page);
    });

    it("never serves an entity-scoped read as the campaign's, or another page", async () => {
      const { call, service, cache } = makeCache();

      await cache.listRelationships(service, "campaign-1", viewer, page);
      await cache.listRelationships(service, "campaign-1", viewer, {
        ...page,
        entityId: "entity-1",
      });
      await cache.listRelationships(service, "campaign-1", viewer, {
        ...page,
        afterId: "r-500",
      });
      await cache.listRelationships(
        service,
        "campaign-1",
        { ...viewer, role: "STORYTELLER" },
        page,
      );

      expect(call).toHaveBeenCalledTimes(4);
    });
  });

  it("keeps the two campaign-wide note lists in separate maps", async () => {
    const listNotes = vi.fn().mockResolvedValue(["all"]);
    const listRoots = vi.fn().mockResolvedValue(["roots"]);
    const noteService = {
      listVisibleNotes: listNotes,
      listVisibleRoots: listRoots,
    } as unknown as NoteService;
    const viewer = { userId: UserId.create(), role: "PLAYER" as const };
    const page = { limit: 500 };
    const cache = new RequestCache(
      {} as unknown as EntityService,
      {} as unknown as CampaignMemberService,
    );

    // Same campaign, different question: the whole note tree is not the set of
    // roots, so a shared key would hand back the wrong list entirely.
    await expect(
      cache.listNotes(noteService, "campaign-1", viewer, page),
    ).resolves.toEqual(["all"]);
    await expect(
      cache.listNoteRoots(noteService, "campaign-1", viewer, page),
    ).resolves.toEqual(["roots"]);
  });

  describe("getMembership", () => {
    it("only calls the underlying service once per (campaignId, userId) pair", async () => {
      const membership = { UserId: "user-1" } as unknown as CampaignMember;
      const getMembership = vi.fn().mockResolvedValue(membership);
      const cache = new RequestCache(
        {} as unknown as EntityService,
        { getMembership } as unknown as CampaignMemberService,
      );

      const results = await Promise.all([
        cache.getMembership("campaign-1", "user-1"),
        cache.getMembership("campaign-1", "user-1"),
      ]);

      expect(results).toEqual([membership, membership]);
      expect(getMembership).toHaveBeenCalledTimes(1);
      expect(getMembership).toHaveBeenCalledWith("campaign-1", "user-1");
    });

    it("distinguishes membership by both campaignId and userId", async () => {
      const getMembership = vi.fn().mockResolvedValue(null);
      const cache = new RequestCache(
        {} as unknown as EntityService,
        { getMembership } as unknown as CampaignMemberService,
      );

      await cache.getMembership("campaign-1", "user-1");
      await cache.getMembership("campaign-2", "user-1");
      await cache.getMembership("campaign-1", "user-2");

      expect(getMembership).toHaveBeenCalledTimes(3);
    });
  });

  // The batched half: distinct keys asked for in the same turn — the rows of
  // one list — are answered by a single read rather than one per row.
  describe("batching distinct keys", () => {
    function cacheWith(
      entityService: Partial<EntityService> = {},
      campaignMemberService: Partial<CampaignMemberService> = {},
    ) {
      return new RequestCache(
        entityService as EntityService,
        campaignMemberService as CampaignMemberService,
      );
    }

    it("hydrates many entities with one findEntities", async () => {
      const findEntity = vi.fn();
      const findEntities = vi.fn(
        async (ids: string[]) =>
          new Map(
            ids.filter((id) => id !== "gone").map((id) => [id, makeEntity(id)]),
          ),
      );
      const cache = cacheWith({ findEntity, findEntities });

      const results = await Promise.all(
        ["e-1", "e-2", "gone"].map((id) => cache.findEntity(id)),
      );

      expect(results.map((entity) => entity?.Id.toString() ?? null)).toEqual([
        "e-1",
        "e-2",
        null,
      ]);
      expect(findEntities).toHaveBeenCalledTimes(1);
      expect(findEntity).not.toHaveBeenCalled();
    });

    it("fails a malformed id on its own, not the batch it would have joined", async () => {
      const findEntities = vi.fn(
        async (ids: string[]) => new Map(ids.map((id) => [id, makeEntity(id)])),
      );
      const cache = cacheWith({ findEntities, findEntity: vi.fn() });

      const [good, bad, other] = await Promise.allSettled([
        cache.findEntity("e-1"),
        cache.findEntity("  "),
        cache.findEntity("e-2"),
      ]);

      expect(good.status).toBe("fulfilled");
      expect(bad.status).toBe("rejected");
      expect(other.status).toBe("fulfilled");
    });

    it("reads memberships once per campaign, matched back by user", async () => {
      const users = [UserId.create(), UserId.create(), UserId.create()];
      const memberFor = (campaignId: string, userId: string) =>
        ({
          CampaignId: campaignId,
          UserId: { toString: () => userId },
        }) as unknown as CampaignMember;
      const getMembership = vi.fn();
      const getMemberships = vi.fn(
        async (campaignId: string, userIds: string[]) =>
          userIds
            // The third user is not a member of campaign-1.
            .filter(
              (id) =>
                !(campaignId === "campaign-1" && id === users[2].toString()),
            )
            .map((id) => memberFor(campaignId, id)),
      );
      const cache = cacheWith({}, { getMembership, getMemberships });

      const results = await Promise.all([
        cache.getMembership("campaign-1", users[0].toString()),
        cache.getMembership("campaign-1", users[1].toString()),
        cache.getMembership("campaign-1", users[2].toString()),
        cache.getMembership("campaign-2", users[2].toString()),
      ]);

      expect(
        results.map((member) =>
          member ? `${member.CampaignId}/${member.UserId.toString()}` : null,
        ),
      ).toEqual([
        `campaign-1/${users[0].toString()}`,
        `campaign-1/${users[1].toString()}`,
        null,
        `campaign-2/${users[2].toString()}`,
      ]);
      // One read per campaign, never per user — and never a member of one
      // campaign answered for another.
      expect(getMemberships).toHaveBeenCalledTimes(2);
      expect(getMembership).not.toHaveBeenCalled();
    });

    it("reads every entity's tags in one listTagsForEntities", async () => {
      const listEntityTags = vi.fn();
      const listTagsForEntities = vi.fn(
        async () => new Map([["e-2", ["villain"]]]),
      );
      const tagService = {
        listEntityTags,
        listTagsForEntities,
      } as unknown as TagService;
      const cache = cacheWith();

      await expect(
        Promise.all([
          cache.listEntityTags(tagService, "e-1"),
          cache.listEntityTags(tagService, "e-2"),
        ]),
      ).resolves.toEqual([[], ["villain"]]);
      expect(listTagsForEntities).toHaveBeenCalledWith(["e-1", "e-2"]);
      expect(listEntityTags).not.toHaveBeenCalled();
    });

    it("reads sessions and their attendees in one read each", async () => {
      const session = { Id: { toString: () => "s-1" } };
      const sessionService = {
        findSession: vi.fn(),
        findSessions: vi.fn(async () => new Map([["s-1", session]])),
        listAttendeeUserIds: vi.fn(),
        listAttendeeUserIdsForSessions: vi.fn(
          async () => new Map([["s-2", ["u-1"]]]),
        ),
      } as unknown as SessionService;
      const cache = cacheWith();

      await expect(
        Promise.all([
          cache.findSession(sessionService, "s-1"),
          cache.findSession(sessionService, "s-2"),
        ]),
      ).resolves.toEqual([session, null]);
      await expect(
        Promise.all([
          cache.listSessionAttendeeUserIds(sessionService, "s-1"),
          cache.listSessionAttendeeUserIds(sessionService, "s-2"),
        ]),
      ).resolves.toEqual([[], ["u-1"]]);
      expect(sessionService.findSessions).toHaveBeenCalledTimes(1);
      expect(
        sessionService.listAttendeeUserIdsForSessions,
      ).toHaveBeenCalledTimes(1);
      expect(sessionService.findSession).not.toHaveBeenCalled();
      expect(sessionService.listAttendeeUserIds).not.toHaveBeenCalled();
    });

    it("reads every event's participants in one read", async () => {
      const entity = makeEntity("e-1");
      const eventService = {
        listParticipants: vi.fn(),
        listParticipantsForEvents: vi.fn(
          async () => new Map([["ev-1", [entity]]]),
        ),
      } as unknown as EventService;
      const cache = cacheWith();

      await expect(
        Promise.all([
          cache.listEventParticipants(eventService, "ev-1"),
          cache.listEventParticipants(eventService, "ev-2"),
        ]),
      ).resolves.toEqual([[entity], []]);
      expect(eventService.listParticipantsForEvents).toHaveBeenCalledTimes(1);
    });

    it("never shares a batch or a result between two request caches", async () => {
      const findEntities = vi.fn(
        async (ids: string[]) => new Map(ids.map((id) => [id, makeEntity(id)])),
      );
      const first = cacheWith({ findEntities, findEntity: vi.fn() });
      const second = cacheWith({ findEntities, findEntity: vi.fn() });

      await Promise.all([
        first.findEntity("e-1"),
        first.findEntity("e-2"),
        second.findEntity("e-1"),
        second.findEntity("e-3"),
      ]);

      expect(findEntities.mock.calls.map(([ids]) => ids)).toEqual([
        ["e-1", "e-2"],
        ["e-1", "e-3"],
      ]);
    });
  });
});
