import { useDesktopWindows } from "../lib/DesktopWindowsContext";
import { searchHitHeading } from "../lib/searchResults";
import type { SearchHitResult } from "../lib/searchResults";
import { useOpenEntityWindowById } from "./useOpenEntityWindowById";
import { useOpenEventWindow } from "./useOpenEventWindow";
import { useOpenNoteWindow } from "./useOpenNoteWindow";

/**
 * Opens whatever window a search result belongs in.
 *
 * Shared by the palette and Explorer so the two cannot drift on where a
 * result leads — which they would, since three of the five types open their
 * own window and two do not:
 *
 * - Entities, notes and events each have a `<prefix>:{id}` window, and this
 *   reuses the same openers every other caller uses. Opening the same record
 *   twice focuses what is already up, and the window survives a reload.
 * - A session has no window of its own — the Sessions list is the only place
 *   one is read — and a chat message has no addressable view at all. Both
 *   open their catalog window instead. Landing in the right app beats landing
 *   nowhere, and a per-message deep link is a feature neither app has yet.
 *
 * Those two go through `restoreWindow`, not `toggle`: clicking a session
 * result while the Sessions window happens to be open must raise it, and
 * `toggle` would close it instead — the one interaction where "open this" and
 * "flip this" differ, and the one where flipping is never what was meant.
 */
export function useOpenSearchHit(campaignId: string) {
  const { restoreWindow } = useDesktopWindows();
  const openEntityWindow = useOpenEntityWindowById(campaignId);
  const openNoteWindow = useOpenNoteWindow(campaignId);
  const openEventWindow = useOpenEventWindow(campaignId);

  return function openSearchHit(hit: SearchHitResult) {
    switch (hit.type) {
      case "ENTITY":
        openEntityWindow(hit.id, searchHitHeading(hit));
        return;
      case "NOTE":
        openNoteWindow(hit.id, searchHitHeading(hit));
        return;
      case "EVENT":
        openEventWindow(hit.id, searchHitHeading(hit));
        return;
      case "SESSION":
        restoreWindow("sessions");
        return;
      case "CHAT_MESSAGE":
        restoreWindow("chat");
        return;
    }
  };
}
