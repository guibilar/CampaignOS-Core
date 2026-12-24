import type { CampaignOSClient } from "./CampaignOSClient";

/**
 * The API's keyset page size for `entities`, `notes` and `relationships`
 * (ENTITIES/NOTES/RELATIONSHIPS_PAGE_SIZE in apps/api): the most one call
 * returns, oldest first. A page shorter than this is the end.
 */
export const API_PAGE_SIZE = 500;

/**
 * How many pages one tool call will walk before giving up and saying so — a
 * bound on the work a single question can cost, not a size the API imposes.
 */
export const MAX_API_PAGES = 20;

export interface AllPages<T> {
  items: T[];
  /** True when MAX_API_PAGES ran out before the API did. */
  incomplete: boolean;
}

/**
 * Optional bounds on one walk, for a caller whose rows can be large. Without
 * them a walk is bounded only by row count — fine for titles, not for note
 * bodies, which run to 100k characters each.
 */
export interface PageWalkOptions<T> {
  /**
   * Rows asked for per call, at most API_PAGE_SIZE. Smaller pages keep any
   * one response small when rows are heavy.
   */
  pageSize?: number;
  /** Calls before giving up. Defaults to MAX_API_PAGES. */
  maxPages?: number;
  /**
   * Stop (and report the walk incomplete) once `measure` summed over the rows
   * read reaches `max`. Checked after each page, so it can overshoot by one
   * page — which is what `pageSize` is for.
   */
  budget?: { max: number; measure: (row: T) => number };
  /**
   * The `after` value that continues past `row`. Defaults to the row's
   * `pageCursor` when the document selected one, else its id. Every walk over
   * `entities`, `notes` and `relationships` must select `pageCursor`: the API
   * looks a bare-id cursor up through the viewer's visibility, so a walk
   * whose last row was hidden mid-walk failed with "Invalid pagination
   * cursor".
   */
  cursor?: (row: T) => string;
}

/**
 * The lookup-free cursor `Entity`, `Note` and `Relationship` carry
 * (`<createdAt>|<id>`), read with no lookup.
 */
export function pageCursorOf(row: { pageCursor: string }): string {
  return row.pageCursor;
}

/** The `entities` cursor. Kept as a name for the callers that pass it. */
export const entityPageCursor = pageCursorOf;

/** The cursor that continues past `row` when no accessor is given. */
function defaultCursor(row: { id: string; pageCursor?: unknown }): string {
  return typeof row.pageCursor === "string" ? row.pageCursor : row.id;
}

/**
 * `rows` without their `pageCursor` — paging plumbing a reader never needs,
 * and an opaque string a model would only be tempted to reuse.
 */
export function withoutPageCursor<T extends object>(
  rows: readonly T[],
): Array<Omit<T, "pageCursor">> {
  return rows.map((row) => {
    const copy: Record<string, unknown> = {
      ...(row as Record<string, unknown>),
    };
    delete copy.pageCursor;
    return copy as Omit<T, "pageCursor">;
  });
}

/**
 * Every row of one keyset-paginated list field, following `after` until a
 * short page. These documents used to send no `first`/`after` at all, so a
 * campaign past 500 rows silently lost its newest ones — the API returns the
 * oldest page — while the tool reported "This is the last page".
 *
 * `query` must declare `$first: Int` and `$after: ID` and pass them to
 * `field`, which must be the only paginated field in the document.
 */
export async function requestAllPages<T extends { id: string }>(
  client: Pick<CampaignOSClient, "request">,
  query: string,
  variables: Record<string, unknown>,
  field: string,
  options: PageWalkOptions<T> = {},
): Promise<AllPages<T>> {
  const pageSize = Math.min(
    Math.max(options.pageSize ?? API_PAGE_SIZE, 1),
    API_PAGE_SIZE,
  );
  const items: T[] = [];
  let after: string | null = null;
  let spent = 0;

  const maxPages = options.maxPages ?? MAX_API_PAGES;

  for (let page = 0; page < maxPages; page++) {
    const data: Record<string, T[]> = await client.request(query, {
      ...variables,
      first: pageSize,
      after,
    });
    const rows = data[field] ?? [];
    items.push(...rows);

    if (rows.length < pageSize) {
      return { items, incomplete: false };
    }

    if (options.budget) {
      for (const row of rows) {
        spent += options.budget.measure(row);
      }
      if (spent >= options.budget.max) {
        return { items, incomplete: true };
      }
    }

    const last = rows[rows.length - 1]!;
    after = options.cursor ? options.cursor(last) : defaultCursor(last);
  }

  return { items, incomplete: true };
}

/** The note a list carries when requestAllPages stopped early. */
export function incompleteNote(field: string): string {
  return `Only the first ${API_PAGE_SIZE * MAX_API_PAGES} ${field} were read; this campaign has more. Narrow the request (a filter or a single entity) to reach the rest.`;
}

/** `result`, plus an `incomplete` note when the walk stopped early. */
export function withIncomplete<R extends object>(
  result: R,
  pages: AllPages<unknown>,
  field: string,
): R & { incomplete?: string } {
  return pages.incomplete
    ? { ...result, incomplete: incompleteNote(field) }
    : result;
}

/**
 * The most rows the API returns for a list field that takes no paging
 * arguments — `sessions`, `campaignTags` and `counters` stop at
 * MAX_LIST_RESULTS in packages/database. A list that comes back this long may
 * have been cut short, and nothing in the response says so.
 */
export const UNPAGED_LIST_CAP = 500;

/**
 * `events` is the exception: the timeline is one ordered list the API reads
 * whole, up to MAX_TIMELINE_EVENTS in packages/domain (pinned by
 * domainConstants.test.ts). Flagging it at 500 told a campaign with 600
 * events its list was incomplete when it was not.
 */
export const TIMELINE_EVENT_CAP = 2000;

/** The note a list carries when an unpaged field came back at the cap. */
export function cappedNote(field: string, cap = UNPAGED_LIST_CAP): string {
  return `The API returns at most ${cap} ${field} and this campaign reached that, so this list may be incomplete: anything past the first ${cap} in this list's order — which for sessions and the timeline means the newest ones — is not returned and cannot be paged to.`;
}

/**
 * `result`, plus an `incomplete` note when `rows` (the full, unpaged field
 * the result was built from) reached `cap` (UNPAGED_LIST_CAP unless the field
 * has its own). Without it a capped list reported "This is the last page"
 * with rows missing.
 */
export function withCapNote<R extends object>(
  result: R,
  rows: readonly unknown[],
  field: string,
  cap = UNPAGED_LIST_CAP,
): R & { incomplete?: string } {
  return rows.length >= cap
    ? { ...result, incomplete: cappedNote(field, cap) }
    : result;
}
