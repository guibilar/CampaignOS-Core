import { createContext, useContext } from "react";

export interface SearchQueryApi {
  query: string;
  setQuery: (query: string) => void;
}

/**
 * The campaign's current search text, shared by the palette and Explorer.
 *
 * It exists for one interaction: typing in the palette, deciding the answer
 * needs more room than five rows per type, and hitting "See all results" —
 * which must open Explorer already showing what was typed, not an empty
 * box asking for it again.
 *
 * A context because the two surfaces are siblings mounted by
 * CampaignDesktopPage, not ancestor and descendant — the same shape and the
 * same reason as ChatFeedContext and MapFocusContext beside it. The page owns
 * the state; this file owns only the channel.
 *
 * It also survives DesktopBoard unmounting a minimized window's content, so
 * rolling Explorer down to the taskbar and back does not lose the query.
 * That is a side benefit, not the reason: search is request/response,
 * and unlike chat or the soundscape it would survive losing its state.
 */
export const SearchQueryContext = createContext<SearchQueryApi | null>(null);

export function useSearchQuery(): SearchQueryApi {
  const value = useContext(SearchQueryContext);

  if (!value) {
    throw new Error(
      "useSearchQuery must be used within a SearchQueryContext.Provider",
    );
  }

  return value;
}
