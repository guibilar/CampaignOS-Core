import { cascadeOffset, useDesktopWindows } from "../lib/DesktopWindowsContext";
import { EntityWindowById } from "../components/EntityWindowById";

// Matches useOpenEntityWindow's, so an entity opened from search and one
// opened from the start menu land at the same size.
const DEFAULT_ENTITY_WINDOW = { width: 460, height: 540 };

/**
 * Opens an entity window knowing only its id and name.
 *
 * The sibling `useOpenEntityWindow` takes a whole `EntitySummary`, which every
 * existing caller already has in hand — a search hit does not, and fetching
 * one just to hand it straight back would duplicate the query
 * `EntityWindowById` already runs. Same `entity:{id}` key either way, so a
 * result opened from search focuses the window the start menu opened rather
 * than stacking a second copy, and `dynamicWindowRegistry` rebuilds it after a
 * reload without knowing which of the two opened it.
 */
export function useOpenEntityWindowById(campaignId: string) {
  const { openWindow, dynamicWindows } = useDesktopWindows();

  return function openEntityWindowById(entityId: string, title: string) {
    const offset = cascadeOffset(dynamicWindows);

    openWindow({
      id: `entity:${entityId}`,
      title,
      render: () => (
        <EntityWindowById entityId={entityId} campaignId={campaignId} />
      ),
      x: 140 + offset,
      y: 80 + offset,
      width: DEFAULT_ENTITY_WINDOW.width,
      height: DEFAULT_ENTITY_WINDOW.height,
    });
  };
}
