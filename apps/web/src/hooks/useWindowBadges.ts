import { useMemo } from "react";

import { useChatUnread } from "../lib/ChatFeedContext";

export interface WindowBadge {
  count: number;
  // True when the real number is above the server's cap — render as "99+".
  capped: boolean;
}

/**
 * Unread counts to draw on a window's shortcut, keyed by catalog window id.
 *
 * Keyed rather than hardcoded per surface so the four places a window is
 * offered — desktop icons, the taskbar, the Start menu, the mobile launcher —
 * stay generic, and the next window that wants a count (Sheet Approvals is the
 * obvious candidate) gets every surface for free by adding a line here.
 *
 * Windows with nothing to report are absent from the map rather than present
 * with a zero, so a surface can branch on presence.
 */
export function useWindowBadges(): Record<string, WindowBadge> {
  const chat = useChatUnread();

  return useMemo(() => {
    const badges: Record<string, WindowBadge> = {};

    if (chat.count > 0) {
      badges.chat = chat;
    }

    return badges;
  }, [chat]);
}
