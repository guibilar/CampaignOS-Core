import { cascadeOffset, useDesktopWindows } from "../lib/DesktopWindowsContext";
import { EventWindow } from "../components/EventWindow";

// Note-window sized rather than entity-window sized: the content is a title,
// a couple of chips and a body of prose, which is the note shape, not the
// seven-tab entity shape.
const DEFAULT_EVENT_WINDOW = { width: 460, height: 520 };

// Shared by every place that opens an event for reading — the Timeline window
// and an entity's Timeline tab. The event:{id} id means opening the same event
// twice focuses the window already up instead of stacking duplicates, and is
// what lets dynamicWindowRegistry rebuild it after a reload.
export function useOpenEventWindow(campaignId: string) {
  const { openWindow, dynamicWindows } = useDesktopWindows();

  return function openEventWindow(
    eventId: string,
    title: string,
    options: { focus?: "steal" | "if-idle" } = {},
  ) {
    const offset = cascadeOffset(dynamicWindows);

    openWindow({
      id: `event:${eventId}`,
      title,
      render: () => <EventWindow eventId={eventId} campaignId={campaignId} />,
      x: 200 + offset,
      y: 92 + offset,
      width: DEFAULT_EVENT_WINDOW.width,
      height: DEFAULT_EVENT_WINDOW.height,
      focus: options.focus,
    });
  };
}
