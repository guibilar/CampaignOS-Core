import {
  createWikiLinkPattern,
  parseSearchSnippet,
  RateLimitError,
  SNIPPET_MATCH_END,
  SNIPPET_MATCH_START,
  ValidationError,
} from "@campaignos/domain";
import type {
  Entity,
  Event,
  Note,
  ChatMessage,
  SearchCandidate,
  SearchCandidatePage,
  SearchQuery,
  SearchRepository,
  SearchScope,
  SessionSearchRecord,
} from "@campaignos/domain";
import { EntityMapper, prisma, Prisma } from "@campaignos/database";

import { NoteMapper } from "../../notes/infrastructure/NoteMapper";
import { EventMapper } from "../../events/infrastructure/EventMapper";
import { SessionMapper } from "../../sessions/infrastructure/SessionMapper";
import { ChatMessageMapper } from "../../chat/infrastructure/ChatMessageMapper";

/**
 * The text-search configuration every query and every generated column in
 * migration 20260815000000_add_search_vectors uses. It has to be identical in
 * both places or the index goes unused and, worse, `to_tsquery` lexes the
 * query differently from how the column was lexed — so it is named once,
 * here, and interpolated as a parameter rather than typed out per query.
 */
const TEXT_SEARCH_CONFIG = "simple";

/**
 * `ts_headline` options. MaxFragments=1 asks for a window centred on the
 * match rather than the head of the text, which is the whole point: a phrase
 * 400 characters into a note must not be reported with an excerpt of the
 * note's opening line.
 *
 * When the column holds no match at all — an entity found by its name, whose
 * description mentions nothing — `ts_headline` falls back to the first
 * MinWords..MaxWords, which is exactly the right thing to show.
 */
const HEADLINE_OPTIONS = [
  `StartSel=${SNIPPET_MATCH_START}`,
  `StopSel=${SNIPPET_MATCH_END}`,
  "MaxWords=28",
  "MinWords=12",
  "MaxFragments=1",
].join(", ");

/** One row of the ranking pass: which record, how well it matched, and the excerpt. */
interface RankedRow {
  id: string;
  rank: number;
  snippet: string;
}

/**
 * Full-text search over the five content types, in two passes per type.
 *
 * The first pass is raw SQL — Postgres full text has no Prisma expression, and
 * `ts_rank_cd`/`ts_headline` have no equivalent at all. It returns ids, ranks
 * and excerpts, nothing else.
 *
 * The second pass loads those ids back through the ordinary Prisma client and
 * the module's existing mapper, so what comes out is the same aggregate every
 * other read path produces. That costs a second round trip per type, and buys
 * the thing that matters: the caller filters with `canViewNote` and
 * `canViewChatMessage` themselves rather than with a visibility rule
 * re-derived from loose columns. A search feature that reimplements
 * visibility is a search feature that will eventually disagree with the rest
 * of the app, and the disagreement surfaces as a player reading a
 * Storyteller's plot.
 */
/**
 * How much of a row's text `ts_headline` reads to build its excerpt.
 *
 * `ts_headline` re-parses the whole text it is given, and a note may hold 100k
 * characters: about 15-20ms per row at that size, for every returned row of
 * every refill round of every type. The match that ranked the row is almost
 * always early enough in the text for a prefix this long to find it; when it
 * is not, the excerpt falls back to the opening of the text, which is what
 * `ts_headline` does for any non-matching input anyway.
 */
export const HEADLINE_SOURCE_CHARS = 20_000;

/**
 * The shared `[[wiki link]]` syntax, as the source text Postgres compiles.
 *
 * A note is stored with its links written out — `[[The Snuffer|entity:<id>]]`
 * — while every reader sees only the label. An excerpt of the stored text
 * therefore showed an id nobody typed, and spent its few words on it. The
 * links are reduced to their labels before `ts_headline` runs rather than in
 * the finished excerpt, because the excerpt can start or stop in the middle
 * of a link, where there is no longer a link to recognise.
 */
const WIKI_LINK_SQL_PATTERN = createWikiLinkPattern().source;

/**
 * An excerpt of `text` around the match, as SQL.
 *
 * `ts_headline` parses the text it is given with the parser that reads
 * "Elf/Human" as one file path and "Room-5" as "Room" and -5, so a match on
 * "human" or "5" — which the index does hold, see migration
 * 20261225100000_search_split_compounds — was neither marked nor used to place
 * the window. A unit separator after each joining character makes the parser
 * see the words apart, and is taken out of the finished excerpt again: replacing
 * the character itself, as the index does, would misquote the text.
 */
function headline(text: Prisma.Sql): Prisma.Sql {
  return Prisma.sql`replace(
    ts_headline(${TEXT_SEARCH_CONFIG}::regconfig,
                regexp_replace(${text}, '([/+-])', '\\1' || chr(31), 'g'),
                q.query, ${HEADLINE_OPTIONS}),
    chr(31), '')`;
}

/**
 * Upper bound on one ranking query, applied per statement with `SET LOCAL`
 * so it cannot leak into a pooled connection's later queries. A search that
 * would run longer is refused with a validation error rather than holding a
 * pool connection.
 */
export const SEARCH_STATEMENT_TIMEOUT_MS = 3_000;

/**
 * How long a client is told to wait before retrying a search the pool had no
 * room for. Short: the pool frees up as soon as any in-flight query ends.
 */
export const SEARCH_BUSY_RETRY_MS = 2_000;

/**
 * Whether Prisma could not even start the ranking transaction: P2028 with its
 * "unable to start a transaction" message, i.e. no pooled connection came
 * free within `maxWait`. That is the server being busy, not the query being
 * slow — the same query a moment later would likely run fine — so it is told
 * apart from a timeout and answered as retryable rather than "try a more
 * specific query", which would send someone rewording a perfectly good one.
 */
export function isPoolExhausted(error: unknown): boolean {
  if (typeof error !== "object" || error === null) {
    return false;
  }
  const { code, message } = error as { code?: string; message?: string };
  return (
    code === "P2028" &&
    /unable to start a transaction/i.test(String(message ?? ""))
  );
}

/**
 * Whether a ranking query was cut off: by its own statement_timeout
 * (SQLSTATE 57014), or by Prisma expiring the interactive transaction it ran
 * in (P2028 other than pool exhaustion — see isPoolExhausted, checked first).
 * Both are "this search took too long", and both used to reach the client as
 * a masked 500.
 */
export function isStatementTimeout(error: unknown): boolean {
  const text = error instanceof Error ? error.message : String(error);
  if (/statement timeout/i.test(text)) {
    return true;
  }
  if (typeof error !== "object" || error === null) {
    return false;
  }
  const { code, meta } = error as { code?: string; meta?: { code?: string } };
  return code === "P2028" || meta?.code === "57014";
}

export class PrismaSearchRepository implements SearchRepository {
  async searchEntities(
    campaignId: string,
    query: SearchQuery,
    limit: number,
    offset: number,
    scope: SearchScope,
  ): Promise<SearchCandidatePage<Entity>> {
    const { rows, hasMore } = await this.rank(
      Prisma.sql`
        SELECT e."id", ts_rank_cd(e."searchVector", q.query) AS rank,
               ${headline(Prisma.sql`left(coalesce(e."description", ''), ${HEADLINE_SOURCE_CHARS})`)} AS snippet
        FROM "Entity" e, ${this.tsQuery(query)} q
        WHERE e."campaignId" = ${campaignId}
          AND e."deletedAt" IS NULL
          AND e."searchVector" @@ q.query
          AND ${readableEntities(scope)}
        ORDER BY rank DESC, e."id" DESC
      `,
      limit,
      offset,
    );

    const records = await prisma.entity.findMany({
      // Deleted since it was ranked: gone, as in every other read.
      where: { id: { in: rows.map((row) => row.id) }, deletedAt: null },
    });

    return {
      candidates: this.zip(rows, records, EntityMapper.toDomain),
      hasMore,
      scanned: rows.length,
    };
  }

  async searchNotes(
    campaignId: string,
    query: SearchQuery,
    limit: number,
    offset: number,
    scope: SearchScope,
  ): Promise<SearchCandidatePage<Note>> {
    const { rows, hasMore } = await this.rank(
      Prisma.sql`
        SELECT n."id", ts_rank_cd(n."searchVector", q.query) AS rank,
               ${headline(Prisma.sql`regexp_replace(left(n."content", ${HEADLINE_SOURCE_CHARS}), ${WIKI_LINK_SQL_PATTERN}, '\\1', 'g')`)} AS snippet
        FROM "Note" n, ${this.tsQuery(query)} q
        WHERE n."campaignId" = ${campaignId}
          AND n."deletedAt" IS NULL
          AND n."searchVector" @@ q.query
          AND ${readableNotes(scope)}
        ORDER BY rank DESC, n."id" DESC
      `,
      limit,
      offset,
    );

    const records = await prisma.note.findMany({
      // Deleted since it was ranked: gone, as in every other read.
      where: { id: { in: rows.map((row) => row.id) }, deletedAt: null },
      // Without this a whisper-equivalent — a TARGETED handout — hydrates
      // with an empty recipient list and canViewNote hides it from the very
      // people it was addressed to. Same reason ChatMessageMapper insists.
      include: { recipients: true },
    });

    return {
      candidates: this.zip(rows, records, NoteMapper.toDomain),
      hasMore,
      scanned: rows.length,
    };
  }

  async searchEvents(
    campaignId: string,
    query: SearchQuery,
    limit: number,
    offset: number,
    scope: SearchScope,
  ): Promise<SearchCandidatePage<Event>> {
    const { rows, hasMore } = await this.rank(
      Prisma.sql`
        SELECT ev."id", ts_rank_cd(ev."searchVector", q.query) AS rank,
               ${headline(Prisma.sql`left(coalesce(ev."description", ''), ${HEADLINE_SOURCE_CHARS})`)} AS snippet
        FROM "Event" ev, ${this.tsQuery(query)} q
        WHERE ev."campaignId" = ${campaignId}
          AND ev."searchVector" @@ q.query
          AND ${readableEvents(scope)}
        ORDER BY rank DESC, ev."id" DESC
      `,
      limit,
      offset,
    );

    const records = await prisma.event.findMany({
      where: { id: { in: rows.map((row) => row.id) } },
    });

    return {
      candidates: this.zip(rows, records, EventMapper.toDomain),
      hasMore,
      scanned: rows.length,
    };
  }

  async searchSessions(
    campaignId: string,
    query: SearchQuery,
    limit: number,
    offset: number,
    scope: SearchScope,
  ): Promise<SearchCandidatePage<SessionSearchRecord>> {
    const { rows, hasMore } = await this.rank(
      Prisma.sql`
        SELECT s."id", ts_rank_cd(s."searchVector", q.query) AS rank,
               ${headline(Prisma.sql`left(coalesce(s."summary", ''), ${HEADLINE_SOURCE_CHARS})`)} AS snippet
        FROM "Session" s, ${this.tsQuery(query)} q
        WHERE s."campaignId" = ${campaignId}
          AND s."searchVector" @@ q.query
          AND ${readableSessions(scope)}
        ORDER BY rank DESC, s."id" DESC
      `,
      limit,
      offset,
    );

    const records = await prisma.session.findMany({
      where: { id: { in: rows.map((row) => row.id) } },
      // canViewSession's fourth argument. Loaded with the page rather than
      // per hit, so the filter stays one query deep however many sessions
      // matched.
      include: { attendees: { select: { userId: true } } },
    });

    return {
      candidates: this.zip(rows, records, (record) => ({
        session: SessionMapper.toDomain(record),
        attendeeUserIds: record.attendees.map((attendee) => attendee.userId),
      })),
      hasMore,
      scanned: rows.length,
    };
  }

  async searchChatMessages(
    campaignId: string,
    query: SearchQuery,
    limit: number,
    offset: number,
    scope: SearchScope,
  ): Promise<SearchCandidatePage<ChatMessage>> {
    const { rows, hasMore } = await this.rank(
      Prisma.sql`
        SELECT m."id", ts_rank_cd(m."searchVector", q.query) AS rank,
               ${headline(Prisma.sql`left(m."body", ${HEADLINE_SOURCE_CHARS})`)} AS snippet
        FROM "ChatMessage" m, ${this.tsQuery(query)} q
        WHERE m."campaignId" = ${campaignId}
          AND m."searchVector" @@ q.query
          AND ${readableChatMessages(scope)}
        ORDER BY rank DESC, m."id" DESC
      `,
      limit,
      offset,
    );

    const records = await prisma.chatMessage.findMany({
      where: { id: { in: rows.map((row) => row.id) } },
      include: { recipients: true },
    });

    return {
      candidates: this.zip(rows, records, ChatMessageMapper.toDomain),
      hasMore,
      scanned: rows.length,
    };
  }

  /**
   * The tsquery, as a one-row subselect the caller joins against.
   *
   * A subselect rather than repeating `to_tsquery(...)` in the three places
   * each query needs it (the match, the rank, the headline): Postgres would
   * fold the duplicates anyway, but naming it once means the match and the
   * ranking provably use the same query, which is the sort of thing that
   * drifts when the two are edited a year apart.
   */
  private tsQuery(query: SearchQuery): Prisma.Sql {
    // ORed with plainto_tsquery of the raw text: that half runs the same
    // parser the column was built with, which is the only way a pasted URL or
    // file path (indexed by Postgres as lexemes this file's tokenizer never
    // produces) can match. See SearchQuery.PlainText.
    return Prisma.sql`
      (SELECT to_tsquery(${TEXT_SEARCH_CONFIG}::regconfig,
                         ${query.toTsQuery()})
              || plainto_tsquery(${TEXT_SEARCH_CONFIG}::regconfig,
                                 ${query.PlainText}) AS query)
    `;
  }

  /**
   * Runs a ranking query one row past `limit` so `hasMore` is an observation
   * rather than a second count query.
   */
  private async rank(
    ranking: Prisma.Sql,
    limit: number,
    offset: number,
  ): Promise<{ rows: RankedRow[]; hasMore: boolean }> {
    let rows: RankedRow[];
    try {
      rows = await prisma.$transaction(async (tx) => {
        // An integer literal, not a bind parameter: SET does not take one.
        await tx.$executeRawUnsafe(
          `SET LOCAL statement_timeout = ${Math.trunc(SEARCH_STATEMENT_TIMEOUT_MS)}`,
        );
        return tx.$queryRaw<RankedRow[]>(
          Prisma.sql`${ranking} LIMIT ${limit + 1} OFFSET ${offset}`,
        );
      });
    } catch (error) {
      if (isPoolExhausted(error)) {
        throw new RateLimitError(
          "Search is busy right now. Try again in a moment.",
          SEARCH_BUSY_RETRY_MS,
        );
      }
      if (isStatementTimeout(error)) {
        throw new ValidationError(
          "That search took too long. Try a more specific query.",
        );
      }
      throw error;
    }

    return { rows: rows.slice(0, limit), hasMore: rows.length > limit };
  }

  /**
   * Rejoins the ranking pass with the hydration pass, in rank order.
   *
   * `findMany` returns rows in whatever order it likes, and the whole value
   * of the first pass is its ordering — so the records are indexed by id and
   * walked in the order the ranking produced, not the other way round. A row
   * whose record has vanished between the two passes (deleted mid-request) is
   * dropped rather than nulled: the caller wants hits, and a hit that no
   * longer exists is not one.
   */
  private zip<TRecord extends { id: string }, TDomain>(
    rows: RankedRow[],
    records: TRecord[],
    toDomain: (record: TRecord) => TDomain,
  ): SearchCandidate<TDomain>[] {
    const byId = new Map(records.map((record) => [record.id, record]));

    return rows.flatMap((row) => {
      const record = byId.get(row.id);

      return record
        ? [
            {
              record: toDomain(record),
              rank: row.rank,
              snippet: parseSearchSnippet(row.snippet),
            },
          ]
        : [];
    });
  }
}

/*
 * The visibility cut, in SQL, one per content type.
 *
 * Each mirrors its domain predicate exactly — `canViewEntity`,
 * `canViewNoteRecord`, `canViewEventVisibility`, `canViewSession`,
 * `canViewChatMessage` — and none replaces it: SearchService still runs every
 * hydrated record through the domain rule, which stays the authoritative
 * check. These exist so the ranking scan walks readable rows only. Filtering
 * only after the scan let a viewer measure it: whether their own low-ranked
 * note came back at a given `limit` depended on how many hidden notes
 * outranked it. If one of these ever disagrees with its predicate the
 * disagreement can only hide a readable row (a missing hit), never surface an
 * unreadable one — the domain filter is still downstream.
 */

function readableEntities(scope: SearchScope): Prisma.Sql {
  if (scope.storytellerTier) {
    return Prisma.sql`TRUE`;
  }
  return Prisma.sql`(e."visibility"::text = 'PUBLIC'
    OR e."ownerUserId" = ${scope.viewerUserId})`;
}

function readableNotes(scope: SearchScope): Prisma.Sql {
  const viewer = scope.viewerUserId;
  const hasRecipients = Prisma.sql`EXISTS (
    SELECT 1 FROM "NoteRecipient" nr WHERE nr."noteId" = n."id")`;
  const isRecipient = Prisma.sql`EXISTS (
    SELECT 1 FROM "NoteRecipient" nr
    WHERE nr."noteId" = n."id" AND nr."userId" = ${viewer})`;
  // A handout with no recipients left reads as PRIVATE (Note.rehydrate).
  const tierOnly = scope.storytellerTier
    ? Prisma.sql`OR n."visibility"::text = 'PRIVATE'
       OR (n."visibility"::text = 'TARGETED' AND NOT ${hasRecipients})`
    : Prisma.empty;
  return Prisma.sql`(n."authorId" = ${viewer}
    OR n."visibility"::text = 'SHARED'
    OR (n."visibility"::text = 'TARGETED' AND ${isRecipient})
    ${tierOnly})`;
}

function readableEvents(scope: SearchScope): Prisma.Sql {
  if (scope.storytellerTier) {
    return Prisma.sql`TRUE`;
  }
  return Prisma.sql`ev."visibility"::text = 'PUBLIC'`;
}

function readableSessions(scope: SearchScope): Prisma.Sql {
  if (scope.storytellerTier) {
    return Prisma.sql`TRUE`;
  }
  return Prisma.sql`(s."visibility"::text = 'PUBLIC' OR EXISTS (
    SELECT 1 FROM "SessionAttendee" sa
    WHERE sa."sessionId" = s."id" AND sa."userId" = ${scope.viewerUserId}))`;
}

function readableChatMessages(scope: SearchScope): Prisma.Sql {
  const viewer = scope.viewerUserId;
  // No Storyteller-tier override on a whisper, as in canViewChatMessage.
  const storytellerChannel = scope.storytellerTier
    ? Prisma.sql`OR m."visibility"::text = 'STORYTELLER'`
    : Prisma.empty;
  return Prisma.sql`(m."authorUserId" = ${viewer}
    OR m."visibility"::text = 'PARTY'
    ${storytellerChannel}
    OR (m."visibility"::text = 'WHISPER' AND EXISTS (
      SELECT 1 FROM "ChatMessageRecipient" cr
      WHERE cr."messageId" = m."id" AND cr."userId" = ${viewer})))`;
}
