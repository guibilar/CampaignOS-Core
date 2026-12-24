import { cascadeOffset, useDesktopWindows } from "../lib/DesktopWindowsContext";
import { ImageWindow } from "../components/ImageWindow";
import { resolveUploadUrl } from "../lib/apiOrigin";

const DEFAULT_IMAGE_WINDOW = { width: 460, height: 460 };

export interface OpenImageWindowArgs {
  // Identifies the picture, not the window: `image:{key}` is the window id, so
  // opening the same image twice focuses the one already up instead of
  // stacking a second copy. Callers namespace it by source
  // ("entity-<id>", "event-<id>", "shared-<id>").
  key: string;
  title: string;
  // Root-relative path served by the API — either an `/uploads/…` path off a
  // record, or the `/shared-images/<token>` one a push delivers.
  path: string;
  alt: string;
  // The campaign this image can be pushed to players from, when the viewer
  // holds a real `/uploads/…` path for it. Omitted for an image that arrived
  // *as* a push: a recipient holds a signed URL rather than a path, so there
  // is nothing for them to re-share and no titlebar action to offer.
  campaignId?: string;
  // See OpenWindowRequest.focus — "if-idle" for a pushed image.
  focus?: "steal" | "if-idle";
}

// Every "open this picture full size" callsite in the app: an entity's
// portrait, a timeline event's illustration, and an image a Storyteller
// pushed to this client.
//
// image:{key} isn't in dynamicWindowRegistry's RESTORERS, so it's pruned from
// saved layout on reload like the *-form windows — a quick peek, reopened with
// one click, not worth persisting. That matters more for a received share than
// it did for a portrait: its URL carries an expiry, and a window restored days
// later would paint a broken image.
export function useOpenImageWindow() {
  const { openWindow, dynamicWindows } = useDesktopWindows();

  return function openImageWindow({
    key,
    title,
    path,
    alt,
    campaignId,
    focus,
  }: OpenImageWindowArgs) {
    const offset = cascadeOffset(dynamicWindows);

    openWindow({
      id: `image:${key}`,
      title,
      // The one opener where re-opening an open id means "show this other
      // picture": a portrait replaced since its window was opened.
      replaceContent: true,
      // Keyed on the picture: re-opening `image:{key}` swaps the content in
      // place, and without a key React reused the old ImageWindow — so a
      // replaced portrait opened at the previous one's zoom and pan.
      render: () => (
        <ImageWindow
          key={path}
          imageUrl={resolveUploadUrl(path)}
          alt={alt}
          share={
            campaignId
              ? {
                  campaignId,
                  imagePath: path,
                  idPrefix: `image-window-${key}`,
                }
              : undefined
          }
        />
      ),
      x: 160 + offset,
      y: 100 + offset,
      width: DEFAULT_IMAGE_WINDOW.width,
      height: DEFAULT_IMAGE_WINDOW.height,
      focus,
    });
  };
}
