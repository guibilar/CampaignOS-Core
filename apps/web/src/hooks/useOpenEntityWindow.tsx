import { cascadeOffset, useDesktopWindows } from "../lib/DesktopWindowsContext";
import { EntityWindow } from "../components/EntityWindow";
import type { EntitySummary } from "../components/EntityWindow";

// Roomier than the 380x420 it opened at through KAN-193: an entity window
// now carries seven tabs and the most content of any window in the app,
// while explorer (560x420) and maps (560x440) already ask for more space to
// show less. Windows the user has already moved or resized keep their own
// geometry — useDesktopLayout only falls back to this the first time.
const DEFAULT_ENTITY_WINDOW = { width: 460, height: 540 };

// Shared by every place that opens an entity:{id} window (the start menu,
// EntityWindow's own Relationships tab, RelationshipGraphWindow's node
// click) — extracted once a 3rd caller needed the same cascade-offset +
// render-function logic, per the "don't extract until it's needed twice
// more" convention used elsewhere in this epic.
export function useOpenEntityWindow(campaignId: string) {
  const { openWindow, dynamicWindows } = useDesktopWindows();

  return function openEntityWindow(
    entity: EntitySummary,
    options: { focus?: "steal" | "if-idle"; revealed?: boolean } = {},
  ) {
    const offset = cascadeOffset(dynamicWindows);
    openWindow({
      id: `entity:${entity.id}`,
      title: entity.name,
      render: () => (
        <EntityWindow
          entity={entity}
          campaignId={campaignId}
          revealed={options.revealed}
        />
      ),
      x: 140 + offset,
      y: 80 + offset,
      width: DEFAULT_ENTITY_WINDOW.width,
      height: DEFAULT_ENTITY_WINDOW.height,
      focus: options.focus,
      // A push re-delivers the entity even if a window for it is already
      // open — and that window can be one that could not read it (restored
      // after a reload, say, and showing "no longer available"). Raising it
      // unchanged would deliver the Storyteller's reveal as that message.
      replaceContent: options.revealed,
    });
  };
}
