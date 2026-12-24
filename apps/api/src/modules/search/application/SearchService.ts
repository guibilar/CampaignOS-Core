import {
  canViewChatMessage,
  canViewEntity,
  canViewEventVisibility,
  canViewNote,
  canViewSession,
  isStorytellerTier,
  SearchQuery,
  SearchResultType,
  SEARCH_RESULT_TYPES,
  UserId,
  ValidationError,
} from "@campaignos/domain";
import type {
  CampaignRole,
  SearchCandidate,
  SearchCandidatePage,
  SearchGroup,
  SearchHit,
  SearchRepository,
  SearchResults,
  SearchScope,
} from "@campaignos/domain";

/** Hits per content type when the caller doesn't say. Sized for a palette. */
export const DEFAULT_SEARCH_LIMIT = 10;

/**
 * The most any one type may return.
 *
 * Low, and deliberately so: `searchCampaign` does not paginate (see the
 * header comment on `search`), so this cap is the entire result set, and a
 * result set nobody will scroll to the bottom of is a result set that only
 * costs latency. Somebody who needs the 51st match needs a narrower query.
 */
export const MAX_SEARCH_LIMIT = 50;

/**
 * How many repository pages one type may walk while filling a filtered page.
 *
 * Same disease as the chat feed's `MAX_FETCH_ROUNDS`, and the same cure:
 * fetch a page, filter it, and if the filtering emptied it, fetch further
 * rather than reporting a short page. Filtering after the fact and then
 * reporting the *unfiltered* count is what turns a search box into a probe —
 * ask for 10, get 1 back alongside "there are more", and you have learned
 * that nine things matching "the ritual" exist in this campaign that you are
 * not allowed to read. Page after page of that maps the Storyteller's prep.
 *
 * Bounded because a Player searching a term that appears almost exclusively
 * in Storyteller-only material would otherwise walk the whole table.
 */
const MAX_FETCH_ROUNDS = 4;

/**
 * Candidates per repository page: one past the caller's limit, so a full
 * group can be told from an overflowing one without a second query.
 *
 * Briefly this was fixed at `MAX_SEARCH_LIMIT + 1`, because the scan window
 * (rounds times page size) was something the caller could dial and measure:
 * step `limit` up until a known row appears, and the step counts the hidden
 * rows that outranked it. The repository now cuts visibility in SQL, so the
 * scan walks readable rows only and there is nothing hidden left in the
 * window to count — and a fixed 51-row page cost a 5-hit palette search ten
 * times the excerpt work it needed.
 */
function scanPageSize(limit: number): number {
  return limit + 1;
}

/** Who is asking. Resolved from the campaign membership by the resolver. */
export interface SearchViewer {
  userId: string;
  role: CampaignRole;
}

export interface SearchOptions {
  types?: SearchResultType[];
  limit?: number;
}

/**
 * Campaign-wide search across entities, notes, events, sessions and chat.
 *
 * **No pagination, by design.** The obvious cursor is `(rank, id)`, and it
 * does not work: rank is a function of the query *and the row*, so it shifts
 * whenever content changes, and two pages of one search can therefore skip a
 * row or repeat one. Keyset paging needs a key that is stable for the
 * lifetime of the traversal, and relevance is not. The honest options were a
 * cursor that quietly loses rows or a capped result set that says so; this is
 * the capped one. `SearchGroup.hasMore` tells a client its query was too
 * broad, and narrowing it is the remedy.
 *
 * **Authorization is the domain's, not a copy of it.** Every hit goes through
 * the same predicate the content's own read path uses — `canViewEntity`
 * (which folds in a player's ownership of their PC), `canViewNote`,
 * `canViewEventVisibility`, `canViewSession`, `canViewChatMessage`. There is
 * no visibility logic in this file, only the plumbing that applies it, and
 * that is not a stylistic preference: a search index is a read path, and a
 * read path with its own second-hand copy of the rules is one refactor away
 * from disagreeing with the first-hand copy. When it does, the failure is a
 * player reading the answer to the mystery they are playing through.
 */
const MAX_RAW_QUERY_LENGTH = 1000;

/**
 * The most one search may spend across every type and refill round.
 *
 * Each ranking query is capped on its own (statement_timeout), but a search
 * runs up to five types of up to MAX_FETCH_ROUNDS queries each, one after
 * another — 20 queries just under their cap held a connection and a request
 * for about a minute. Checked before each query, so one already running may
 * still finish past it; that bounds the whole at this plus one query's cap.
 */
export const SEARCH_DEADLINE_MS = 8_000;

export const SEARCH_DEADLINE_MESSAGE =
  "That search took too long. Try a more specific query.";

export class SearchService {
  constructor(
    private readonly repository: SearchRepository,
    /** Injected so tests can move time without timers. */
    private readonly now: () => number = Date.now,
  ) {}

  async search(
    campaignId: string,
    rawQuery: string,
    viewer: SearchViewer,
    options: SearchOptions = {},
  ): Promise<SearchResults> {
    // Only the first few tokens are ever searched, but the whole string was
    // tokenized and echoed back first — so a request-sized query cost a
    // request-sized parse and response for nothing.
    if (rawQuery.length > MAX_RAW_QUERY_LENGTH) {
      throw new ValidationError(
        `A search query cannot exceed ${MAX_RAW_QUERY_LENGTH} characters.`,
      );
    }

    const query = SearchQuery.parse(rawQuery);
    const limit = clampLimit(options.limit);
    const types = options.types?.length ? options.types : SEARCH_RESULT_TYPES;
    // Requested order is ignored in favour of a fixed one so a client can
    // render stable sections; duplicates in the argument collapse.
    const requested = SEARCH_RESULT_TYPES.filter((type) =>
      types.includes(type),
    );

    if (query.isEmpty) {
      // Every empty group, not an empty list: the caller asked about these
      // types and the answer for each is "nothing", which is what a section
      // header with a zero beside it should say.
      return {
        query: rawQuery,
        groups: requested.map((type) => ({ type, hits: [], hasMore: false })),
        totalCount: 0,
      };
    }

    const scope: SearchScope = {
      viewerUserId: viewer.userId,
      storytellerTier: isStorytellerTier(viewer.role),
    };
    // One type at a time, not Promise.all: each ranking query runs in its own
    // short transaction (for its statement_timeout), and five of them at once
    // held five pooled connections per search — two concurrent searches could
    // take the whole pool and starve every other request.
    const deadline = this.now() + SEARCH_DEADLINE_MS;
    const groups: SearchGroup[] = [];
    for (const type of requested) {
      groups.push(
        await this.searchType(
          type,
          campaignId,
          query,
          viewer,
          scope,
          limit,
          deadline,
        ),
      );
    }

    return {
      query: rawQuery,
      groups,
      totalCount: groups.reduce((total, group) => total + group.hits.length, 0),
    };
  }

  private searchType(
    type: SearchResultType,
    campaignId: string,
    query: SearchQuery,
    viewer: SearchViewer,
    scope: SearchScope,
    limit: number,
    deadline: number,
  ): Promise<SearchGroup> {
    const collect = <T>(
      fetchPage: (
        take: number,
        skip: number,
      ) => Promise<SearchCandidatePage<T>>,
      isVisible: (record: T) => boolean,
      toHit: (record: T, candidate: SearchCandidate<T>) => SearchHit,
    ) => this.collect(type, limit, deadline, fetchPage, isVisible, toHit);
    switch (type) {
      case SearchResultType.ENTITY:
        return collect(
          (take, skip) =>
            this.repository.searchEntities(
              campaignId,
              query,
              take,
              skip,
              scope,
            ),
          (entity) => canViewEntity(entity, viewer.role, viewer.userId),
          (entity, candidate) => ({
            type,
            id: entity.Id.toString(),
            campaignId,
            title: entity.Name,
            subtitle: entity.Type,
            snippet: candidate.snippet,
            rank: candidate.rank,
            authorUserId: null,
            visibility: entity.Visibility,
            updatedAt: entity.UpdatedAt,
          }),
        );

      case SearchResultType.NOTE:
        return collect(
          (take, skip) =>
            this.repository.searchNotes(campaignId, query, take, skip, scope),
          (note) =>
            canViewNote(note, UserId.fromString(viewer.userId), viewer.role),
          (note, candidate) => ({
            type,
            id: note.Id.toString(),
            campaignId,
            title: note.Title,
            subtitle: null,
            snippet: candidate.snippet,
            rank: candidate.rank,
            authorUserId: note.AuthorId.toString(),
            visibility: note.Visibility,
            updatedAt: note.UpdatedAt,
          }),
        );

      case SearchResultType.EVENT:
        return collect(
          (take, skip) =>
            this.repository.searchEvents(campaignId, query, take, skip, scope),
          (event) => canViewEventVisibility(event.Visibility, viewer.role),
          (event, candidate) => ({
            type,
            id: event.Id.toString(),
            campaignId,
            title: event.Title,
            // The in-fiction label ("Day 14, after the festival"), which is
            // how a timeline entry is identified at the table — not
            // `createdAt`, which says when it was typed up.
            subtitle: event.OccurredAt,
            snippet: candidate.snippet,
            rank: candidate.rank,
            authorUserId: null,
            visibility: event.Visibility,
            updatedAt: event.UpdatedAt,
          }),
        );

      case SearchResultType.SESSION:
        return collect(
          (take, skip) =>
            this.repository.searchSessions(
              campaignId,
              query,
              take,
              skip,
              scope,
            ),
          ({ session, attendeeUserIds }) =>
            canViewSession(
              session,
              UserId.fromString(viewer.userId),
              viewer.role,
              attendeeUserIds,
            ),
          ({ session }, candidate) => ({
            type,
            id: session.Id.toString(),
            campaignId,
            title: `Session ${session.SessionNumber}`,
            // A session's date is a calendar day stored as UTC midnight. The
            // server can't know the viewer's locale, so it sends the bare
            // yyyy-mm-dd and leaves formatting to the client — a full ISO
            // timestamp read back through `new Date` lands on the previous
            // day for every viewer west of UTC.
            subtitle: session.Date.toISOString().slice(0, 10),
            snippet: candidate.snippet,
            rank: candidate.rank,
            authorUserId: null,
            visibility: session.Visibility,
            updatedAt: session.UpdatedAt,
          }),
        );

      case SearchResultType.CHAT_MESSAGE:
        return collect(
          (take, skip) =>
            this.repository.searchChatMessages(
              campaignId,
              query,
              take,
              skip,
              scope,
            ),
          (message) => canViewChatMessage(message, viewer.userId, viewer.role),
          (message, candidate) => ({
            type,
            // Titleless on purpose — see SearchHit.title.
            title: null,
            id: message.Id.toString(),
            campaignId,
            subtitle: null,
            snippet: candidate.snippet,
            rank: candidate.rank,
            authorUserId: message.AuthorUserId,
            visibility: message.Visibility,
            updatedAt: message.EditedAt ?? message.CreatedAt,
          }),
        );
    }
  }

  /**
   * The refill loop, written once for all five types.
   *
   * Deliberately *not* shared with the chat feed's copy, which it otherwise
   * closely resembles. Two things differ, and both are load-bearing:
   *
   * - Chat resumes a keyset cursor; this walks an offset. Search's ordering
   *   is by rank, which has no cursor (see `search`), but is stable *within*
   *   one request, so an offset is sound here and would not be there.
   * - Chat may report `hasMore: true` on a short page when it runs out of
   *   rounds, because its client can page onwards from the last visible
   *   message and eventually get the rest. Search has nowhere to page to, so
   *   the same flag would be a bare statement that hidden rows exist,
   *   answering nothing and telling the viewer something they should not
   *   learn. Here `hasMore` counts *visible* hits only, and running out of
   *   rounds reports `false` — an understatement rather than a leak.
   */
  private async collect<T>(
    type: SearchResultType,
    limit: number,
    deadline: number,
    fetchPage: (take: number, skip: number) => Promise<SearchCandidatePage<T>>,
    isVisible: (record: T) => boolean,
    toHit: (record: T, candidate: SearchCandidate<T>) => SearchHit,
  ): Promise<SearchGroup> {
    const hits: SearchHit[] = [];
    // Advances past every candidate examined, visible or not, so each round
    // moves strictly further down the ranking.
    let offset = 0;

    for (let round = 0; round < MAX_FETCH_ROUNDS; round++) {
      // Refused outright rather than answered with what was found so far: a
      // short or missing group would read as "nothing else matches", which is
      // not what happened.
      if (this.now() >= deadline) {
        throw new ValidationError(SEARCH_DEADLINE_MESSAGE);
      }
      const page = await fetchPage(scanPageSize(limit), offset);

      for (const candidate of page.candidates) {
        if (isVisible(candidate.record)) {
          hits.push(toHit(candidate.record, candidate));
        }
      }

      const scanned = page.scanned ?? page.candidates.length;
      if (!page.hasMore || hits.length > limit || scanned === 0) {
        break;
      }

      offset += scanned;
    }

    return {
      type,
      hits: hits.slice(0, limit),
      // The surplus hit fetched above, and nothing else. Never `page.hasMore`,
      // which counts rows this viewer was refused.
      hasMore: hits.length > limit,
    };
  }
}

function clampLimit(limit?: number | null): number {
  return Math.min(Math.max(limit ?? DEFAULT_SEARCH_LIMIT, 1), MAX_SEARCH_LIMIT);
}
