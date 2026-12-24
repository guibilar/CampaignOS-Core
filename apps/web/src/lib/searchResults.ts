import {
  CalendarDays,
  Clock,
  MessageSquare,
  Shapes,
  StickyNote,
} from "lucide-react";
import type { LucideIcon } from "lucide-react";
import { SearchQuery } from "@campaignos/domain";

import type { SearchCampaignQuery, SearchResultType } from "../gql/graphql";

export type SearchGroupResult =
  SearchCampaignQuery["searchCampaign"]["groups"][number];
export type SearchHitResult = SearchGroupResult["hits"][number];

/**
 * The search answer, but only when it answers `term`. urql keeps the previous
 * variables' data while a new query is in flight, so without this the hits
 * for "quicksilve" sat under a box reading "quicksilver" for the length of a
 * round trip — results for a question nobody is asking any more. The server
 * echoes the query it ran, which is what this compares against.
 */
export function searchDataForTerm<
  T extends { searchCampaign: { query: string } },
>(data: T | undefined, term: string): T | undefined {
  return data && data.searchCampaign.query.trim() === term ? data : undefined;
}

/**
 * The order result sections appear in, on every surface. Matches the server's
 * group order — a client that reordered them would make the palette and
 * Explorer disagree about where to look for a note.
 */
export const SEARCH_TYPE_ORDER: SearchResultType[] = [
  "ENTITY",
  "NOTE",
  "EVENT",
  "SESSION",
  "CHAT_MESSAGE",
];

interface SearchTypeMeta {
  label: string;
  plural: string;
  icon: LucideIcon;
}

// Icons deliberately match the surfaces these hits open into — the Timeline
// window's clock, Explorer's notes branch and NoteViewWindow's sticky note —
// so a row is recognisable as "the thing over there" before its text is read.
const SEARCH_TYPE_META: Record<SearchResultType, SearchTypeMeta> = {
  ENTITY: { label: "Entity", plural: "Entities", icon: Shapes },
  NOTE: { label: "Note", plural: "Notes", icon: StickyNote },
  EVENT: { label: "Event", plural: "Timeline", icon: Clock },
  SESSION: { label: "Session", plural: "Sessions", icon: CalendarDays },
  CHAT_MESSAGE: { label: "Message", plural: "Chat", icon: MessageSquare },
};

export function searchTypeMeta(type: SearchResultType): SearchTypeMeta {
  return SEARCH_TYPE_META[type];
}

/**
 * The heading for one result row.
 *
 * A chat message has no title — the server sends null rather than a
 * placeholder — so its author stands in, which is what a reader scanning chat
 * results is actually looking for. The final fallback covers an author who has
 * since left the campaign.
 */
export function searchHitHeading(hit: SearchHitResult): string {
  return (
    hit.title ?? hit.author?.user.displayName ?? searchTypeMeta(hit.type).label
  );
}

/** The plain text of a snippet, for a title attribute or an accessible name. */
export function searchSnippetText(hit: SearchHitResult): string {
  return hit.snippet.map((segment) => segment.text).join("");
}

/**
 * The id a surface uses to key and address this row.
 *
 * Prefixed with the type because ids are only unique *within* a type, and a
 * flattened keyboard-navigable list needs one id space. Not coincidentally
 * the same `<prefix>:<id>` shape the window manager uses — see
 * useOpenSearchHit, which parses it back apart.
 */
export function searchHitKey(hit: SearchHitResult): string {
  return `${hit.type}:${hit.id}`;
}

// The feature (Campaign.disabledWindows id) whose window each result type
// opens into — see useOpenSearchHit. Entities have no toggle.
const SEARCH_TYPE_FEATURE: Partial<Record<SearchResultType, string>> = {
  NOTE: "notes",
  EVENT: "timeline",
  SESSION: "sessions",
  CHAT_MESSAGE: "chat",
};

/** Whether a result type's feature is switched on for this campaign. */
export function isSearchTypeEnabled(
  type: SearchResultType,
  disabledWindows: readonly string[],
): boolean {
  const feature = SEARCH_TYPE_FEATURE[type];
  return feature === undefined || !disabledWindows.includes(feature);
}

/**
 * Groups with at least one hit, in the canonical order — minus any type
 * whose feature the campaign has turned off. Its rows would open a window
 * the desktop never draws (it filters disabled ids out of the catalog), so a
 * hit there marked a window open, invisibly, and left it in front.
 */
export function nonEmptyGroups(
  groups: SearchGroupResult[],
  disabledWindows: readonly string[] = [],
): SearchGroupResult[] {
  return SEARCH_TYPE_ORDER.flatMap((type) => {
    if (!isSearchTypeEnabled(type, disabledWindows)) return [];
    const group = groups.find((candidate) => candidate.type === type);
    return group && group.hits.length > 0 ? [group] : [];
  });
}

/**
 * Whether a typed term is worth sending to `searchCampaign`.
 *
 * Judged on the words the server will actually search, not the raw length:
 * "a." is two characters but one one-letter token, which the server turns
 * into the `a:*` prefix query — every word in the campaign starting with "a",
 * the exact query a minimum length exists to avoid. One word of two or more
 * characters is enough; the others then narrow it.
 */
export function isSearchableTerm(term: string): boolean {
  return SearchQuery.parse(term).Tokens.some((token) => token.length >= 2);
}
