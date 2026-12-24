import { cascadeOffset, useDesktopWindows } from "../lib/DesktopWindowsContext";
import { LazyNoteViewWindow } from "../components/LazyNoteWindows";

const DEFAULT_NOTE_WINDOW = { width: 460, height: 520 };

// Shared by every place that opens a note for reading — Explorer's notes
// branch, an entity's Notes tab, a `[[wiki link]]`, a backlink, the command
// palette, quick-create. Mirrors
// useOpenEntityWindow; the note:{id} id means following the same link twice
// focuses the window that's already open instead of stacking duplicates.
export function useOpenNoteWindow(campaignId: string) {
  const { openWindow, dynamicWindows } = useDesktopWindows();

  return function openNoteWindow(noteId: string, title: string) {
    const offset = cascadeOffset(dynamicWindows);

    openWindow({
      id: `note:${noteId}`,
      title,
      render: () => (
        <LazyNoteViewWindow noteId={noteId} campaignId={campaignId} />
      ),
      x: 180 + offset,
      y: 88 + offset,
      width: DEFAULT_NOTE_WINDOW.width,
      height: DEFAULT_NOTE_WINDOW.height,
    });
  };
}
