/** Default page size for any list-returning tool. */
export const DEFAULT_LIMIT = 25;

/** Ceiling a caller may raise the page size to. */
export const MAX_LIMIT = 100;

export function clampLimit(limit: number | undefined): number {
  if (!limit || limit < 1) {
    return DEFAULT_LIMIT;
  }

  return Math.min(limit, MAX_LIMIT);
}

export function clampOffset(offset: number | undefined): number {
  if (!offset || offset < 0) {
    return 0;
  }

  return Math.floor(offset);
}

/**
 * Strips nulls, undefineds and empty collections from a tool result.
 *
 * Tool output is read by a model, one token at a time, out of a finite
 * context window — so `"description": null` on four hundred entities is
 * hundreds of tokens spent saying nothing. Absence carries the same meaning
 * for far less.
 *
 * `false` and `0` are kept: those are answers.
 *
 * OUTPUT ONLY. This used to double as the input scrubber for every write tool,
 * where the requirement is the opposite one — there an empty string or an empty
 * array is frequently the entire point of the call, and stripping it turned
 * "clear this note's body" into a successful no-op. Building a mutation input
 * is `toInput` in ./input, and the two are deliberately separate functions so
 * that a change to one cannot silently reach the other.
 */
export function compact<T>(value: T): T {
  if (Array.isArray(value)) {
    return value.map((item) => compact(item)) as unknown as T;
  }

  if (value && typeof value === "object") {
    const entries = Object.entries(value as Record<string, unknown>)
      .filter(([, item]) => {
        if (item === null || item === undefined) {
          return false;
        }

        if (Array.isArray(item) && item.length === 0) {
          return false;
        }

        if (typeof item === "string" && item === "") {
          return false;
        }

        return true;
      })
      .map(([key, item]) => [key, compact(item)]);

    return Object.fromEntries(entries) as T;
  }

  return value;
}

export interface Truncated<T> {
  items: T[];
  /**
   * Present only when the window is not the whole list. A model that cannot
   * tell a complete list from a truncated one will confidently answer "there
   * are 25 entities" — so when we clip, we say so, in the payload it reads,
   * and we say where the next page starts.
   */
  truncated?: {
    returned: number;
    total: number;
    offset: number;
    nextOffset?: number;
    note: string;
  };
}

/**
 * Takes one page out of a list and describes what it left behind.
 *
 * `offset` exists because `limit` alone made record 101 unreachable: the cap is
 * 100, and a campaign with more entities than that had no way to show the rest
 * short of narrowing filters until they fit. Slicing happens here rather than in
 * the API — the fetch is still unbounded, which is tracked in
 * a known gap — but the records at least become addressable.
 */
export function truncate<T>(
  items: T[],
  limit: number,
  offset = 0,
): Truncated<T> {
  const start = clampOffset(offset);
  const page = items.slice(start, start + limit);

  if (start === 0 && items.length <= limit) {
    return { items: page };
  }

  const end = start + page.length;
  const nextOffset = end < items.length ? end : undefined;
  const more = nextOffset
    ? ` Pass "offset": ${nextOffset} for the next page.`
    : " This is the last page.";

  return {
    items: page,
    truncated: {
      returned: page.length,
      total: items.length,
      offset: start,
      nextOffset,
      note:
        start === 0
          ? `Showing the first ${page.length} of ${items.length}. Raise "limit" (max ${MAX_LIMIT}) to see more at once, or pass "offset": ${nextOffset ?? items.length} for the next page.`
          : `Showing ${page.length} of ${items.length}, starting at ${start}.${more}`,
    },
  };
}

/**
 * Compacts a page without letting the page itself disappear.
 *
 * `compact` drops empty arrays, which is right for an incidental field and
 * wrong for the one the caller asked for: a search with no matches would come
 * back as `{}` rather than as an empty list, and "no results" is an answer
 * worth being able to distinguish from a malformed response. Same reasoning as
 * `get_entity` putting `relationships` back after compaction.
 */
export function listResult<T>(page: Truncated<T>): Truncated<T> {
  return { ...compact(page), items: compact(page.items) };
}

/**
 * Case-insensitive substring match across the given fields.
 *
 * Used by search_notes because the API has no server-side text search for
 * notes — EntityFilter.nameContains is the only one in the schema. That is a
 * real limitation, documented on the tool, and the reason list caps matter.
 */
export function matchesQuery(
  query: string | undefined,
  ...fields: Array<string | null | undefined>
): boolean {
  if (!query) {
    return true;
  }

  const needle = query.toLowerCase();

  return fields.some((field) => field?.toLowerCase().includes(needle));
}

/** How much of a matched note body to quote back around the hit. */
const SNIPPET_RADIUS = 120;

/**
 * A short window of `content` around the first match, for a search result.
 *
 * search_notes used to return every matched note's *entire* body — twenty-five
 * full notes to answer "which notes mention the harbour". The snippet is what
 * the caller actually needs to pick one, and `get_note` is one call away for
 * the rest.
 */
export function snippet(
  content: string | null | undefined,
  query: string | undefined,
): string | undefined {
  if (!content) {
    return undefined;
  }

  const at = query ? content.toLowerCase().indexOf(query.toLowerCase()) : 0;
  const from = Math.max(0, (at < 0 ? 0 : at) - SNIPPET_RADIUS);
  const to = Math.min(content.length, from + SNIPPET_RADIUS * 2);
  const body = content.slice(from, to);

  return `${from > 0 ? "…" : ""}${body}${to < content.length ? "…" : ""}`;
}
