import type { Entity } from "../entity";
import type { Event } from "../event";
import type { Note } from "../note";
import type { ChatMessage } from "../chatMessage";
import type { Session } from "../session";
import type { SearchQuery } from "./SearchQuery";
import type { SearchSnippetSegment } from "./SearchSnippet";

/**
 * One full-text hit, still carrying the whole record rather than a projection
 * of it.
 *
 * The record is the aggregate, not a row, and that is load-bearing: the
 * caller's next move is to ask `canViewNote` / `canViewEntity` /
 * `canViewChatMessage` whether this viewer may see it, and those take domain
 * objects. A repository that returned `{ id, title, rank }` would force the
 * service to re-derive the visibility rule from loose columns, which is the
 * one thing a search feature must not do — see SearchService.
 */
export interface SearchCandidate<T> {
  record: T;
  /**
   * `ts_rank_cd` against the query, higher is better. Comparable within a
   * content type; across types it is only a tiebreak, because a note body and
   * an entity name are not on the same scale (see SearchService's grouping).
   */
  rank: number;
  snippet: SearchSnippetSegment[];
}

/**
 * A window onto one content type's ranked matches, restricted to rows the
 * `SearchScope` may read but not yet checked against the domain predicate.
 * `hasMore` describes such rows still past this window.
 */
export interface SearchCandidatePage<T> {
  candidates: SearchCandidate<T>[];
  hasMore: boolean;
  /**
   * How many ranked rows this window covered. More than `candidates.length`
   * when a row was deleted between ranking and loading it; a caller paging
   * by offset must advance by this, or the next window starts inside this
   * one and repeats its rows. Defaults to `candidates.length`.
   */
  scanned?: number;
}

/**
 * A session plus the attendee list `canViewSession` needs. Sessions are the
 * one searchable type whose visibility rule reaches outside its own row: a
 * PRIVATE session is readable by whoever was at the table, which lives in
 * `SessionAttendee`. Fetching it alongside rather than per-hit keeps the
 * filter from becoming N queries deep in a loop.
 */
export interface SessionSearchRecord {
  session: Session;
  attendeeUserIds: string[];
}

/**
 * Whose search this is, as the repository needs it: enough to cut the
 * candidate scan down to rows this viewer may read *before* ranking walks
 * them.
 *
 * The cut is a scan bound, not the authorization. The service still runs
 * every hydrated record through the content's own domain predicate, which
 * stays the authoritative check; the SQL half exists because filtering only
 * after the scan let the scan window itself be measured. A refill loop that
 * examines N ranked rows, hidden and visible alike, returns a viewer's own
 * low-ranked note or not depending on how many hidden rows outrank it — and a
 * caller who can vary N learns that count. Walking readable rows only takes
 * the hidden ones out of the arithmetic.
 */
export interface SearchScope {
  viewerUserId: string;
  /** `isStorytellerTier(role)` — the tier every visibility rule pivots on. */
  storytellerTier: boolean;
}

/**
 * Ranked full-text lookup, one method per searchable content type.
 *
 * Not one polymorphic `search(types)` method: the five tables have five
 * different shapes, five different weightings and five different sets of
 * columns that are safe to index (an Entity's `extensionValues` is
 * deliberately absent — see the migration), and a union return type would
 * only move that switch somewhere less obvious.
 *
 * `offset` exists for the service's refill loop, not for user-facing
 * pagination. Within one request the ordering is deterministic
 * (`rank DESC, id DESC`), so walking it with offsets is sound; across
 * requests rank is not stable enough to be a cursor, which is why
 * `searchCampaign` caps rather than paginates.
 */
export interface SearchRepository {
  searchEntities(
    campaignId: string,
    query: SearchQuery,
    limit: number,
    offset: number,
    scope: SearchScope,
  ): Promise<SearchCandidatePage<Entity>>;

  searchNotes(
    campaignId: string,
    query: SearchQuery,
    limit: number,
    offset: number,
    scope: SearchScope,
  ): Promise<SearchCandidatePage<Note>>;

  searchEvents(
    campaignId: string,
    query: SearchQuery,
    limit: number,
    offset: number,
    scope: SearchScope,
  ): Promise<SearchCandidatePage<Event>>;

  searchSessions(
    campaignId: string,
    query: SearchQuery,
    limit: number,
    offset: number,
    scope: SearchScope,
  ): Promise<SearchCandidatePage<SessionSearchRecord>>;

  searchChatMessages(
    campaignId: string,
    query: SearchQuery,
    limit: number,
    offset: number,
    scope: SearchScope,
  ): Promise<SearchCandidatePage<ChatMessage>>;
}
