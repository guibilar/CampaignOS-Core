import {
  EntityId,
  SessionId,
  UserId,
  type CampaignMember,
  type CampaignRole,
  type Entity,
  type NoteLink,
  type User,
  type UserRepository,
} from "@campaignos/domain";
import type {
  EntityViewer,
  Event,
  Note,
  NoteViewer,
  Relationship,
  RelationshipViewer,
  Session,
  Tag,
} from "@campaignos/domain";
import type {
  EntityPageArgs,
  EntityService,
} from "../modules/entities/application/EntityService";
import type { CampaignMemberService } from "../modules/campaignMembers/application/CampaignMemberService";
import type { EventService } from "../modules/events/application/EventService";
import type {
  NotePageArgs,
  NoteService,
} from "../modules/notes/application/NoteService";
import type {
  RelationshipPageArgs,
  RelationshipService,
} from "../modules/relationships/application/RelationshipService";
import type { SessionService } from "../modules/sessions/application/SessionService";
import type { TagService } from "../modules/tags/application/TagService";
import { BatchLoader } from "./batchLoader";

/** Repository batch reads cap at MAX_LIST_RESULTS rows; stay under it. */
const ID_BATCH_SIZE = 500;

/**
 * Runs `Id.fromString`'s validation for one key before it joins a batch, so a
 * malformed id fails its own lookup (as the single read did) instead of
 * failing every other key that happened to share its batch.
 */
function validated<V>(
  key: string,
  parse: (key: string) => unknown,
  load: () => Promise<V>,
): Promise<V> {
  try {
    parse(key);
  } catch (error) {
    return Promise.reject(error);
  }
  return load();
}

const MEMBERSHIP_KEY_SEPARATOR = "\u0000";

/**
 * Page reads are keyed by everything that shapes the rows, viewer included:
 * visibility is now applied inside the query, so a cached page is only valid
 * for the viewer (and role) it was read for.
 */
function pageKey(
  campaignId: string,
  viewer: { userId: { toString(): string } | string; role: string },
  page: { afterId?: string; limit: number },
): string {
  return [
    campaignId,
    viewer.userId.toString(),
    viewer.role,
    page.afterId ?? "",
    page.limit,
  ].join(":");
}

/**
 * Per-request memoization for the lookups that field resolvers issue once
 * per parent object rather than once per request — see KAN-222.
 *
 * A map with 200 pins calls Marker.entity 200 times, but most of those pins
 * point at a handful of distinct entities; every non-Storyteller
 * `relationships` query rebuilds the same campaign-wide visibility roster;
 * and Entity.markers/Entity.territories each re-check the viewer's own
 * membership per entity. None of that needs to touch the database more than
 * once per distinct key per request.
 *
 * One instance is constructed per request in createContext, so nothing here
 * is ever shared across requests or users — a cache that outlived a request
 * would serve stale entities and leak data between viewers. Callers that
 * genuinely need a fresh read within the same request (a mutation followed
 * by a read of what it just changed) should go through entityService /
 * campaignMemberService directly rather than this cache — the same
 * limitation any per-request DataLoader would have.
 *
 * Memoizing alone only removes duplicate lookups. The hot list fields —
 * a note's links, an entity's tags, an event's participants and session, a
 * member's user — ask about a *different* id per row, so those also go
 * through BatchLoader (graphql/batchLoader.ts): distinct ids requested in the
 * same turn are answered by one read. Each loader lives on this per-request
 * instance, so batching never crosses requests or viewers either.
 */
export class RequestCache {
  private readonly entityPages = new Map<string, Promise<Entity[]>>();
  private readonly visibleIds = new Map<string, Promise<Set<string>>>();
  private readonly linkedEntities = new Map<string, Promise<Entity[]>>();
  private readonly linkedNotes = new Map<string, Promise<Note[]>>();
  private readonly noteBacklinks = new Map<string, Promise<Note[]>>();
  private readonly backlinkLoaders = new Map<string, BatchLoader<Note[]>>();
  private readonly entityBacklinks = new Map<string, Promise<Note[]>>();
  private readonly notesByCampaign = new Map<string, Promise<Note[]>>();
  private readonly parentNotes = new Map<string, Promise<Note | null>>();
  private readonly noteRootsByCampaign = new Map<string, Promise<Note[]>>();
  private readonly sessionsByCampaign = new Map<string, Promise<Session[]>>();

  private readonly eventsByCampaign = new Map<string, Promise<Event[]>>();
  private readonly eventRanks = new Map<string, Promise<Map<string, number>>>();
  private readonly relationshipPages = new Map<
    string,
    Promise<Relationship[]>
  >();

  /*
   * The batched lookups (see graphql/batchLoader.ts). Memoized per key like
   * every cache here, and additionally collapsed: N distinct keys asked for in
   * the same turn cost one read, not N. Loaders that need a service the cache
   * isn't constructed with are built on first use from the service the caller
   * passes, exactly as the per-call service arguments below already work.
   */
  private readonly entityLoader: BatchLoader<Entity | null>;
  private readonly membershipLoader: BatchLoader<CampaignMember | null>;
  private tagLoader?: BatchLoader<Tag[]>;
  private noteLinkLoader?: BatchLoader<NoteLink[]>;
  private noteLoader?: BatchLoader<Note | null>;
  private sessionLoader?: BatchLoader<Session | null>;
  private attendeeLoader?: BatchLoader<string[]>;
  private participantLoader?: BatchLoader<Entity[]>;
  private userLoader?: BatchLoader<User | null>;

  constructor(
    private readonly entityService: EntityService,
    private readonly campaignMemberService: CampaignMemberService,
  ) {
    this.entityLoader = new BatchLoader<Entity | null>(
      (ids) => this.entityService.findEntities(ids),
      () => null,
      {
        maxBatchSize: ID_BATCH_SIZE,
        loadOne: (id) => this.entityService.findEntity(id),
      },
    );
    this.membershipLoader = new BatchLoader<CampaignMember | null>(
      (keys) => this.loadMemberships(keys),
      () => null,
      {
        maxBatchSize: ID_BATCH_SIZE,
        loadOne: (key) => {
          const [campaignId, userId] = key.split(MEMBERSHIP_KEY_SEPARATOR);
          return this.campaignMemberService.getMembership(campaignId, userId);
        },
      },
    );
  }

  private async loadMemberships(
    keys: string[],
  ): Promise<Map<string, CampaignMember>> {
    const usersByCampaign = new Map<string, string[]>();

    for (const key of keys) {
      const [campaignId, userId] = key.split(MEMBERSHIP_KEY_SEPARATOR);
      usersByCampaign.set(campaignId, [
        ...(usersByCampaign.get(campaignId) ?? []),
        userId,
      ]);
    }

    const found = new Map<string, CampaignMember>();
    await Promise.all(
      [...usersByCampaign].map(async ([campaignId, userIds]) => {
        const members = await this.campaignMemberService.getMemberships(
          campaignId,
          userIds,
        );
        for (const member of members) {
          found.set(
            `${campaignId}${MEMBERSHIP_KEY_SEPARATOR}${member.UserId.toString()}`,
            member,
          );
        }
      }),
    );

    return found;
  }

  findEntity(id: string): Promise<Entity | null> {
    return validated(id, EntityId.fromString, () => this.entityLoader.load(id));
  }

  // Only the unfiltered page is cached: a filtered call goes straight to the
  // service so a narrower result never gets handed back for a broader request
  // or vice versa. Keyed by viewer as well, since visibility is applied inside
  // the query and a cached page is only valid for who it was read for.
  listEntities(
    entityService: Pick<EntityService, "listVisibleEntities">,
    campaignId: string,
    viewer: EntityViewer,
    page: EntityPageArgs,
  ): Promise<Entity[]> {
    const key = pageKey(campaignId, viewer, page);
    let cached = this.entityPages.get(key);

    if (!cached) {
      cached = entityService.listVisibleEntities(campaignId, viewer, page);
      this.entityPages.set(key, cached);
    }

    return cached;
  }

  /**
   * The ids of every entity the viewer may see, memoized per (campaign,
   * viewer, role). What the relationship, dice-roll and plugin-state guards
   * ask "is this entity visible" against. Ids only and uncapped, so unlike the
   * capped entity roster it replaces it cannot make an entity past the 500th
   * look invisible.
   */
  visibleEntityIds(
    entityService: Pick<EntityService, "listVisibleEntityIds">,
    campaignId: string,
    viewer: EntityViewer,
  ): Promise<Set<string>> {
    const key = [campaignId, viewer.userId, viewer.role].join(":");
    let cached = this.visibleIds.get(key);

    if (!cached) {
      cached = entityService.listVisibleEntityIds(campaignId, viewer);
      this.visibleIds.set(key, cached);
    }

    return cached;
  }

  // Entity.tags fires once per entity, so listing N entities with their tags
  // used to issue N uncached queries (an N+1). Memoized per entity id, mirroring
  // findEntity/getMembership. The TagService is passed in rather than held on
  // the cache because the cache is constructed in createContext without it.
  //
  // Batched as well: the entity is the parent the caller already holds, so
  // the tags of every entity in a list come from one entityTag read.
  listEntityTags(
    tagService: Pick<TagService, "listEntityTags" | "listTagsForEntities">,
    entityId: string,
  ): Promise<Tag[]> {
    this.tagLoader ??= new BatchLoader<Tag[]>(
      (ids) => tagService.listTagsForEntities(ids),
      () => [],
      {
        maxBatchSize: ID_BATCH_SIZE,
        loadOne: (id) => tagService.listEntityTags(id),
      },
    );

    return this.tagLoader.load(entityId);
  }

  /**
   * Drops the memoized tags of one entity. A tag write calls this, because a
   * mutation document runs its root fields serially against one cache: with
   * two addTagToEntity on the same entity, the second's returned
   * `Entity.tags` was the first's memoized list, missing the tag just added.
   */
  forgetEntityTags(entityId: string): void {
    this.tagLoader?.clear(entityId);
  }

  /**
   * The four note-link lookups, memoized by the id they hang off.
   *
   * Unlike the caches above these are not about an N+1 — they are about a
   * *cycle*. Note.linkedNotes and Note.backlinks both return Notes, and
   * Note.linkedEntities -> Entity.backlinks comes back to Note as well, so a
   * query may re-enter the same type at every level. Uncached, walking that
   * cycle D levels deep across a set of N mutually-linked notes issues
   * O(N^D) reads: the same note's backlinks are fetched once for every path
   * that reaches it. Memoized per id, the whole traversal costs one read per
   * *distinct* note or entity it touches, no matter how many times it is
   * reached — O(N) instead of O(N^D).
   *
   * That is a large constant-factor win but not a bound on its own: the
   * resolvers still run once per path even when every read is a cache hit,
   * which is what graphql/executionBudget.ts exists to cap. These two work
   * together — the budget stops the fan-out, this keeps the database out of
   * it entirely.
   *
   * The NoteService is passed in per call rather than held on the cache for
   * the same reason listEntityTags takes its TagService: the cache is
   * constructed in createContext before those services are in scope.
   */
  //
  // Both are batched on top of the memo: a page of N notes reads the links of
  // all N in one query (shared by linkedEntities and linkedNotes, which both
  // start from the same links), then hydrates every target through one
  // by-id read — the same live-row filter and link order the per-note
  // hydrate in NoteService applies.
  listLinkedEntities(
    noteService: Pick<
      NoteService,
      "listLinkedEntities" | "listLinksForNotes" | "findNotes"
    >,
    noteId: string,
  ): Promise<Entity[]> {
    let cached = this.linkedEntities.get(noteId);

    if (!cached) {
      cached = this.loadNoteLinks(noteService, noteId).then(async (links) => {
        const entities = await Promise.all(
          links
            .map((link) => link.TargetEntityId)
            .filter((id): id is string => id !== null)
            .map((id) => this.findEntity(id)),
        );
        return entities.filter((entity): entity is Entity => entity !== null);
      });
      this.linkedEntities.set(noteId, cached);
    }

    return cached;
  }

  listLinkedNotes(
    noteService: Pick<
      NoteService,
      "listLinkedNotes" | "listLinksForNotes" | "findNotes"
    >,
    noteId: string,
  ): Promise<Note[]> {
    let cached = this.linkedNotes.get(noteId);

    if (!cached) {
      cached = this.loadNoteLinks(noteService, noteId).then(async (links) => {
        const notes = await Promise.all(
          links
            .map((link) => link.TargetNoteId)
            .filter((id): id is string => id !== null)
            .map((id) => this.findNote(noteService, id)),
        );
        return notes.filter((note): note is Note => note !== null);
      });
      this.linkedNotes.set(noteId, cached);
    }

    return cached;
  }

  private loadNoteLinks(
    noteService: Pick<NoteService, "listLinksForNotes">,
    noteId: string,
  ): Promise<NoteLink[]> {
    this.noteLinkLoader ??= new BatchLoader<NoteLink[]>(
      (ids) => noteService.listLinksForNotes(ids),
      () => [],
    );

    return this.noteLinkLoader.load(noteId);
  }

  private findNote(
    noteService: Pick<NoteService, "findNotes">,
    id: string,
  ): Promise<Note | null> {
    this.noteLoader ??= new BatchLoader<Note | null>(
      (ids) => noteService.findNotes(ids),
      () => null,
      { maxBatchSize: ID_BATCH_SIZE },
    );

    return this.noteLoader.load(id);
  }

  //
  // First pages are batched across notes: every note in a list asks for its
  // backlinks with the same viewer and page size, so one read answers them
  // all (findVisibleBacklinksForNotes). A cursor is per note, so a later page
  // still goes to the service on its own.
  listNoteBacklinks(
    noteService: Pick<
      NoteService,
      "listNoteBacklinks" | "listNoteBacklinksForNotes"
    >,
    campaignId: string,
    noteId: string,
    viewer: NoteViewer,
    page: NotePageArgs,
  ): Promise<Note[]> {
    if (page.afterId === undefined) {
      const batchKey = pageKey(campaignId, viewer, page);
      let loader = this.backlinkLoaders.get(batchKey);

      if (!loader) {
        loader = new BatchLoader<Note[]>(
          (ids) =>
            noteService.listNoteBacklinksForNotes(
              campaignId,
              ids,
              viewer,
              page.limit,
            ),
          () => [],
          {
            loadOne: (id) =>
              noteService.listNoteBacklinks(campaignId, id, viewer, page),
          },
        );
        this.backlinkLoaders.set(batchKey, loader);
      }

      return loader.load(noteId);
    }

    const key = `${noteId}:${pageKey(campaignId, viewer, page)}`;
    let cached = this.noteBacklinks.get(key);

    if (!cached) {
      cached = noteService.listNoteBacklinks(campaignId, noteId, viewer, page);
      this.noteBacklinks.set(key, cached);
    }

    return cached;
  }

  listEntityBacklinks(
    noteService: Pick<NoteService, "listEntityBacklinks">,
    campaignId: string,
    entityId: string,
    viewer: NoteViewer,
    page: NotePageArgs,
  ): Promise<Note[]> {
    const key = `${entityId}:${pageKey(campaignId, viewer, page)}`;
    let cached = this.entityBacklinks.get(key);

    if (!cached) {
      cached = noteService.listEntityBacklinks(
        campaignId,
        entityId,
        viewer,
        page,
      );
      this.entityBacklinks.set(key, cached);
    }

    return cached;
  }

  /**
   * The campaign-wide root list reads, memoized per campaign.
   *
   * Same collapse as the note-link lookups above, aimed at a different shape.
   * Aliases make every root selection its own resolver call, so
   *
   *   { a0: notes(campaignId:"c"){content} … a249: notes(campaignId:"c"){content} }
   *
   * is 250 identical `listNotes` calls issued concurrently, each returning up
   * to MAX_LIST_RESULTS (500) *whole* Notes — content included, and content
   * runs to MAX_CONTENT_LENGTH (100k) characters. That is ~125,000 rows and
   * tens of gigabytes of strings from a two-level document that neither the
   * depth cap nor the execution budget has any reason to object to. Memoized,
   * the 250 selections share one read of 500 rows.
   *
   * Only the *campaign-wide, unfiltered* read is cached, exactly as
   * listEntities is: these keys are a campaignId alone, so anything narrowed
   * by a filter or an id has to go to its service directly rather than risk
   * being served a differently-scoped result.
   *
   * Caching the read, not the answer: every caller still applies its own
   * visibility filter to the shared array afterwards (filterNotesByVisibility,
   * filterViewableSessions, …). Two viewers never share a RequestCache — one
   * is built per request — but a single request can reach the same list from
   * more than one place, and the filtering must stay with the caller that
   * knows which membership it is filtering for.
   *
   * The services are passed per call rather than held on the cache for the
   * same reason listEntityTags takes its TagService: the cache is constructed
   * in createContext before those services exist.
   */
  listNotes(
    noteService: Pick<NoteService, "listVisibleNotes">,
    campaignId: string,
    viewer: NoteViewer,
    page: NotePageArgs,
  ): Promise<Note[]> {
    const key = pageKey(campaignId, viewer, page);
    let cached = this.notesByCampaign.get(key);

    if (!cached) {
      cached = noteService.listVisibleNotes(campaignId, viewer, page);
      this.notesByCampaign.set(key, cached);
    }

    return cached;
  }

  /**
   * A note's parent, memoized by the parent's id: `Note.parentNoteId` and
   * `Note.parent` both need it to decide whether the viewer may see that
   * parent, and siblings in a list share one — so a page of N children costs
   * one read per distinct parent, not two per child.
   */
  findParentNote(
    noteService: Pick<NoteService, "getParent">,
    note: Note,
  ): Promise<Note | null> {
    const parentId = note.ParentNoteId?.toString();

    if (!parentId) {
      return Promise.resolve(null);
    }

    let cached = this.parentNotes.get(parentId);

    if (!cached) {
      cached = noteService.getParent(note);
      this.parentNotes.set(parentId, cached);
    }

    return cached;
  }

  listNoteRoots(
    noteService: Pick<NoteService, "listVisibleRoots">,
    campaignId: string,
    viewer: NoteViewer,
    page: NotePageArgs,
  ): Promise<Note[]> {
    const key = pageKey(campaignId, viewer, page);
    let cached = this.noteRootsByCampaign.get(key);

    if (!cached) {
      cached = noteService.listVisibleRoots(campaignId, viewer, page);
      this.noteRootsByCampaign.set(key, cached);
    }

    return cached;
  }

  /**
   * One session read per id per request. The dice and search filters ask
   * about the session of every row they examine, so a page of 100 rolls in
   * one session used to cost 200 queries — and aliasing the root field
   * multiplied that by however many aliases the cost rule let through.
   */
  findSession(
    sessionService: Pick<SessionService, "findSession" | "findSessions">,
    id: string,
  ): Promise<Session | null> {
    this.sessionLoader ??= new BatchLoader<Session | null>(
      (ids) => sessionService.findSessions(ids),
      () => null,
      {
        maxBatchSize: ID_BATCH_SIZE,
        loadOne: (sessionId) => sessionService.findSession(sessionId),
      },
    );

    const loader = this.sessionLoader;
    return validated(id, SessionId.fromString, () => loader.load(id));
  }

  listSessionAttendeeUserIds(
    sessionService: Pick<
      SessionService,
      "listAttendeeUserIds" | "listAttendeeUserIdsForSessions"
    >,
    sessionId: string,
  ): Promise<string[]> {
    this.attendeeLoader ??= new BatchLoader<string[]>(
      (ids) => sessionService.listAttendeeUserIdsForSessions(ids),
      () => [],
      { loadOne: (id) => sessionService.listAttendeeUserIds(id) },
    );

    const loader = this.attendeeLoader;
    return validated(sessionId, SessionId.fromString, () =>
      loader.load(sessionId),
    );
  }

  /** An event's participants, batched across the events of a list. */
  listEventParticipants(
    eventService: Pick<
      EventService,
      "listParticipants" | "listParticipantsForEvents"
    >,
    eventId: string,
  ): Promise<Entity[]> {
    this.participantLoader ??= new BatchLoader<Entity[]>(
      (ids) => eventService.listParticipantsForEvents(ids),
      () => [],
      { loadOne: (id) => eventService.listParticipants(id) },
    );

    return this.participantLoader.load(eventId);
  }

  /**
   * A user by id, batched — CampaignMember.user over a member roster, a chat
   * page's authors and a dice log's rollers are the same handful of people.
   */
  findUser(
    userRepository: Pick<UserRepository, "findById" | "findByIds">,
    userId: string,
  ): Promise<User | null> {
    this.userLoader ??= new BatchLoader<User | null>(
      async (ids) => {
        const users = await userRepository.findByIds(
          ids.map((id) => UserId.fromString(id)),
        );
        return new Map(users.map((user) => [user.Id.toString(), user]));
      },
      () => null,
      {
        maxBatchSize: ID_BATCH_SIZE,
        loadOne: (id) => userRepository.findById(UserId.fromString(id)),
      },
    );

    const loader = this.userLoader;
    return validated(userId, UserId.fromString, () => loader.load(userId));
  }

  /**
   * Keyed by (campaign, viewer): the list is narrowed to what the viewer may
   * see inside the query (see SessionService.listSessions), so one viewer's
   * read must never be served to another within the same request.
   */
  listSessions(
    sessionService: Pick<SessionService, "listSessions">,
    campaignId: string,
    viewer: { userId: UserId; role: CampaignRole },
  ): Promise<Session[]> {
    const key = `${campaignId}:${viewer.userId.toString()}:${viewer.role}`;
    let cached = this.sessionsByCampaign.get(key);

    if (!cached) {
      cached = sessionService.listSessions(campaignId, viewer);
      this.sessionsByCampaign.set(key, cached);
    }

    return cached;
  }

  /**
   * Keyed by (campaign, role): the list is filtered by visibility inside the
   * query (see EventService.listEvents), so one role's read must never be
   * served to another within the same request.
   */
  listEvents(
    eventService: Pick<EventService, "listEvents">,
    campaignId: string,
    role: CampaignRole,
  ): Promise<Event[]> {
    const key = `${campaignId}:${role}`;
    let cached = this.eventsByCampaign.get(key);

    if (!cached) {
      cached = eventService.listEvents(campaignId, role);
      this.eventsByCampaign.set(key, cached);
    }

    return cached;
  }

  /**
   * Each event's 1-based position among the events `role` may read, keyed by
   * event id. Backs `Event.sortOrder` below Storyteller tier: the stored value
   * is renumbered across the whole campaign, so passing it through would let a
   * Player count the hidden events between two visible ones. Built from the
   * same role-filtered, timeline-ordered list `events` returns, once per
   * request.
   */
  visibleEventRanks(
    eventService: Pick<EventService, "listEvents">,
    campaignId: string,
    role: CampaignRole,
  ): Promise<Map<string, number>> {
    const key = `${campaignId}:${role}`;
    let cached = this.eventRanks.get(key);

    if (!cached) {
      cached = this.listEvents(eventService, campaignId, role).then(
        (events) =>
          new Map(
            events.map((event, index) => [event.Id.toString(), index + 1]),
          ),
      );
      this.eventRanks.set(key, cached);
    }

    return cached;
  }

  /**
   * One page of the relationships the viewer may see, memoized per (campaign,
   * viewer, role, entity scope, page). The entity scope is part of the key so
   * an entity-scoped read can never be served as the campaign's.
   */
  listRelationships(
    relationshipService: Pick<RelationshipService, "listVisibleRelationships">,
    campaignId: string,
    viewer: RelationshipViewer,
    page: RelationshipPageArgs,
  ): Promise<Relationship[]> {
    const key = `${pageKey(campaignId, viewer, page)}:${page.entityId ?? ""}`;
    let cached = this.relationshipPages.get(key);

    if (!cached) {
      cached = relationshipService.listVisibleRelationships(
        campaignId,
        viewer,
        page,
      );
      this.relationshipPages.set(key, cached);
    }

    return cached;
  }

  /**
   * Batched by campaign: a chat page's authors, a dice log's rollers or a
   * session's attendees resolve in one membership read per campaign.
   */
  getMembership(
    campaignId: string,
    userId: string,
  ): Promise<CampaignMember | null> {
    return validated(userId, UserId.fromString, () =>
      this.membershipLoader.load(
        `${campaignId}${MEMBERSHIP_KEY_SEPARATOR}${userId}`,
      ),
    );
  }
}
