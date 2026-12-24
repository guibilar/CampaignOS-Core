import { useRef } from "react";
import { ZoomIn, ZoomOut } from "lucide-react";
import { IconButton } from "@campaignos/ui";

import { useCampaignRole } from "../hooks/useCampaignRole";
import { useImageZoom, MIN_SCALE } from "../hooks/useImageZoom";
import { useIsScenario } from "../hooks/useIsScenario";
import { useWindowTitleBarAction } from "../lib/WindowChromeContext";
import { ShareImageAction } from "./ShareImageAction";
import styles from "./ImageWindow.module.css";

export interface ImageWindowShare {
  campaignId: string;
  // The stored `/uploads/<ownerId>/<file>` path, which is what the mutation
  // takes. Absent for a window that is itself the result of a share: a
  // recipient holds a signed URL, not a path, and cannot re-share.
  imagePath: string;
  idPrefix: string;
}

export interface ImageWindowProps {
  imageUrl: string;
  alt: string;
  share?: ImageWindowShare;
}

// Content-only window — just the image, contain-fit and centered. No queries
// of its own: the caller already resolved the URL, so there is nothing left to
// fetch.
//
// Two pieces of behaviour beyond that. The Storyteller's "Show to players"
// trigger in the titlebar, which is why every picture in the app now opens
// through here rather than through a portrait-shaped or scene-shaped variant;
// a window that arrived *from* such a push passes no `share` and so registers
// nothing — a player cannot re-broadcast, and has nothing to re-broadcast
// with. And zoom (`useImageZoom`), because a map fragment or a handout scan
// is unreadable at the size a 460x460 window fits it into: wheel/pinch,
// drag to pan, double-click to toggle, +/-/0 and the arrows from the
// keyboard, plus the button pair below for anyone who wants a control to
// click.
export function ImageWindow({ imageUrl, alt, share }: ImageWindowProps) {
  // Called unconditionally, as hooks must be, and paused when there is nothing
  // to share — a received image window would otherwise fire two campaign
  // queries to decide about an action it can never render.
  const { isWriter, members } = useCampaignRole(share?.campaignId ?? "", {
    pause: !share,
  });
  const isScenario = useIsScenario(share?.campaignId);
  const viewportRef = useRef<HTMLDivElement>(null);
  const imageRef = useRef<HTMLImageElement>(null);
  const zoom = useImageZoom(viewportRef, imageRef);

  useWindowTitleBarAction(
    share && isWriter && !isScenario ? (
      <ShareImageAction
        campaignId={share.campaignId}
        imagePath={share.imagePath}
        members={members}
        idPrefix={share.idPrefix}
      />
    ) : null,
  );

  const percent = Math.round(zoom.scale * 100);

  return (
    <div className={styles.wrap}>
      {/* Focusable so the keyboard shortcuts have somewhere to land, and
          labelled as a group because what is focused is the frame around
          the picture, not the picture itself (which keeps its own alt
          text on the <img> below). */}
      <div
        ref={viewportRef}
        className={styles.viewport}
        data-pannable={zoom.canPan ? "" : undefined}
        data-panning={zoom.isPanning ? "" : undefined}
        role="group"
        aria-label={`${alt} — scroll or use the zoom controls to magnify`}
        // A picture that can be magnified and dragged has to be reachable
        // without a mouse, and the keyboard shortcuts below need somewhere
        // to land — but the frame is a group, not a control, so the rule
        // has no role to accept here. Every shortcut it carries is also on
        // a button in the chip, so nothing is keyboard-only.
        // eslint-disable-next-line jsx-a11y/no-noninteractive-tabindex
        tabIndex={0}
        {...zoom.viewportProps}
      >
        <img
          ref={imageRef}
          className={styles.image}
          src={imageUrl}
          alt={alt}
          style={zoom.imageStyle}
          // The browser's own image drag would otherwise start on every
          // pan and leave a ghost picture following the cursor.
          draggable={false}
        />
      </div>
      <div className={styles.controls}>
        <IconButton
          icon={ZoomOut}
          label="Zoom out"
          variant="ghost"
          className={styles.controlButton}
          onClick={zoom.zoomOut}
          disabled={!zoom.canZoomOut}
        />
        {/* The readout doubles as the reset, the way a browser's own zoom
            indicator does — one control instead of a third button. */}
        <button
          type="button"
          className={styles.level}
          onClick={zoom.reset}
          disabled={zoom.scale === MIN_SCALE}
          title="Reset to fit"
          aria-label={`Zoom ${percent}% — reset to fit`}
        >
          {percent}%
        </button>
        <IconButton
          icon={ZoomIn}
          label="Zoom in"
          variant="ghost"
          className={styles.controlButton}
          onClick={zoom.zoomIn}
          disabled={!zoom.canZoomIn}
        />
      </div>
    </div>
  );
}
