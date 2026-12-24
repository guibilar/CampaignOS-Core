import { createContext, useContext } from "react";

import { useCampaignChatFeed } from "../hooks/useCampaignChatFeed";
import type {
  CampaignChatFeed,
  CampaignChatUnread,
} from "../hooks/useCampaignChatFeed";

// Messages fetched per page of history, and the page size `loadMore` appends.
export const CHAT_PAGE_SIZE = 50;

export const ChatFeedContext = createContext<CampaignChatFeed | null>(null);

export interface ChatFeedStateOptions {
  campaignId: string;
  // False when the Owner has turned the Chat window off for this campaign, or
  // in a scenario workspace — the feed then costs nothing at all rather than
  // holding a stream open for a feature the table isn't using.
  enabled: boolean;
  // This member, so the badge doesn't count what they said themselves. The
  // page already resolves it for the taskbar and the window chrome.
  currentUserId?: string | null;
}

/**
 * The campaign's chat feed, owned once by `CampaignDesktopPage` (mirroring
 * `useMapFocusState`/`DesktopWindowsContext`) rather than by `ChatWindow`.
 *
 * It lives up there because `DesktopBoard` unmounts a *minimized* window's
 * content — so a chat that owned its own subscription stopped receiving the
 * moment someone rolled it down to the taskbar, and stayed silent until they
 * opened it again. That is the same reason `SoundboardWidget` and
 * `TimerTrayWidget` are mounted unconditionally in the page instead of being
 * catalog entries, and the same reason `DiceRollFeedbackListener` exists apart
 * from `DiceRollsWindow`.
 *
 * Pagination lives here too, not just the live tail. Splitting them would mean
 * two components each running a `campaignChatMessages` query against the same
 * feed, and the window would still have to merge the page-owner's tail with
 * its own history. Keeping the whole feed in one place also means loaded
 * history survives closing and reopening the window, and gives the unread
 * count a single source to read from.
 */
export function useChatFeedState({
  campaignId,
  enabled,
  currentUserId,
}: ChatFeedStateOptions): CampaignChatFeed {
  return useCampaignChatFeed({
    campaignId,
    pageSize: CHAT_PAGE_SIZE,
    pause: !enabled,
    currentUserId,
  });
}

/**
 * The campaign's chat feed. Throws outside the provider rather than returning
 * null: every consumer renders inside `CampaignDesktopPage`, so a missing
 * provider is a wiring mistake, and a silent empty feed would look exactly
 * like a quiet table.
 */
export function useChatFeed(): CampaignChatFeed {
  const feed = useContext(ChatFeedContext);

  if (!feed) {
    throw new Error(
      "useChatFeed must be used within a ChatFeedContext.Provider",
    );
  }

  return feed;
}

/**
 * The campaign's unread chat count, or zero outside the provider.
 *
 * Non-throwing, unlike `useChatFeed`, and the difference is deliberate: a
 * missing feed means a broken chat window, but a missing badge is just an
 * absent badge. Several surfaces that render one (desktop icons, the taskbar,
 * the Start menu) are also unit-tested standalone, and none of them should
 * need a chat provider to render a list of windows.
 */
export function useChatUnread(): CampaignChatUnread {
  const feed = useContext(ChatFeedContext);

  return feed?.unread ?? { count: 0, capped: false };
}
