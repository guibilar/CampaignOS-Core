import type { SearchResultType } from "./SearchResultType";
import type { SearchSnippetSegment } from "./SearchSnippet";

/**
 * One row in a result list, carrying exactly enough to render it and to open
 * the window it belongs to — `type` plus `id` are the `entity:{id}` /
 * `note:{id}` / `event:{id}` window keys the rest of the app already uses, so
 * search needs no routing layer of its own.
 */
export interface SearchHit {
  type: SearchResultType;
  id: string;
  /**
   * The campaign the hit belongs to. Redundant to a caller who searched one
   * campaign, and not redundant to the GraphQL layer, which needs the pair
   * (campaignId, authorUserId) to resolve `author` lazily the way the chat
   * feed already does.
   */
  campaignId: string;
  /**
   * Null for a chat message, which is the one searchable thing with no title
   * of any kind. Filling it with "Chat message" would be a label pretending
   * to be data; the surfaces render `authorUserId`'s display name there
   * instead, which is what a reader scanning a chat result actually needs.
   */
  title: string | null;
  /**
   * The one-line qualifier beside the title: an entity's type, an event's
   * in-fiction date, a session's real one. Not a second excerpt — that is
   * `snippet`.
   */
  subtitle: string | null;
  snippet: SearchSnippetSegment[];
  rank: number;
  /**
   * Who wrote it, for the two authored types (notes and chat messages), null
   * for the rest. A user id and not a name: resolving it to a display name is
   * a lookup, and the GraphQL layer already does that lazily for exactly this
   * pair of types.
   */
  authorUserId: string | null;
  /**
   * The record's own visibility level, as its type spells it (`PUBLIC`,
   * `STORYTELLER`, `SHARED`, `WHISPER`, …). Carried so a Storyteller-tier
   * reader — or their AI assistant — can tell party-visible material from
   * hidden material without a second read per hit.
   */
  visibility: string;
  /**
   * When this content last changed, for a client that wants to sort by recency
   * instead of relevance. A chat message reports its last edit, or when it was
   * sent if it was never edited.
   */
  updatedAt: Date;
}

/**
 * One content type's hits.
 *
 * `hasMore` is computed *after* visibility filtering and means "there are
 * more results you may read than fit in the cap" — never "there are more
 * results". The distinction is the whole reason the service has a refill
 * loop: a flag that counted rows the viewer was refused would let anyone
 * measure how much of a campaign is being kept from them.
 */
export interface SearchGroup {
  type: SearchResultType;
  hits: SearchHit[];
  hasMore: boolean;
}

export interface SearchResults {
  /** Echoed back so a client can tell a stale response from a current one. */
  query: string;
  /**
   * One group per requested type, in a fixed order, including the types that
   * matched nothing — a client rendering section headers with counts wants
   * "Notes 0", not a section that vanishes and reflows the list.
   */
  groups: SearchGroup[];
  /** Hits actually returned across every group — again, post-filter. */
  totalCount: number;
}
