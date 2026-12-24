import { useState } from "react";
import type { LucideIcon } from "lucide-react";
import { Icon } from "@campaignos/ui";

import { resolveUploadUrl } from "../../lib/apiOrigin";
import styles from "../ExplorerWindow.module.css";

export interface ExplorerThumbProps {
  image?: string | null;
  /** The glyph to draw when there is no image, or when the image won't load. */
  icon: LucideIcon;
  iconSize: number;
  /** The box the image fills, so the browser reserves it before loading. */
  size: number;
  className: string;
}

/**
 * One item's picture: its upload if it has one, its type's glyph otherwise.
 *
 * A component rather than the two inline copies this replaces, because the
 * fallback needs state. `ExplorerItem.icon` is documented as the stand-in for
 * a missing thumbnail, but a *broken* one — a deleted upload, a half-finished
 * one — used to render the browser's broken-image glyph instead, which is
 * the one case where the fallback was most wanted.
 */
export function ExplorerThumb({
  image,
  icon,
  iconSize,
  size,
  className,
}: ExplorerThumbProps) {
  // Keyed to the src that failed rather than a bare boolean: a deleted upload
  // or a transient failure during lazy loading would otherwise pin the
  // fallback glyph in place even after a refetch handed the item a new,
  // working image.
  const [failedSrc, setFailedSrc] = useState<string | null>(null);
  const failed = image !== undefined && image !== null && failedSrc === image;

  return (
    <span className={className} aria-hidden="true">
      {image && !failed ? (
        <img
          src={resolveUploadUrl(image)}
          alt=""
          // A large-icons folder of sixty entities asked for sixty full-size
          // uploads at once. The container is already a fixed square, so the
          // dimensions cost no layout and let the browser skip what is
          // scrolled out of view.
          loading="lazy"
          decoding="async"
          width={size}
          height={size}
          className={styles.thumbImage}
          onError={() => setFailedSrc(image)}
        />
      ) : (
        <Icon icon={icon} size={iconSize} />
      )}
    </span>
  );
}
