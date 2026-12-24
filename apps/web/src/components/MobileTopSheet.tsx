import type { HTMLAttributes, ReactNode, RefObject } from "react";
import { X } from "lucide-react";
import { IconButton } from "@campaignos/ui";

import styles from "./MobileTopSheet.module.css";

export interface MobileTopSheetProps {
  // Referenced by the opener's aria-controls.
  id?: string;
  open: boolean;
  onClose: () => void;
  title: string;
  // Extra controls rendered between the title and the built-in close button.
  headerActions?: ReactNode;
  children: ReactNode;
  // Sheets whose body manages its own scrolling (or has none) opt out of
  // the default scroll container.
  scroll?: boolean;
  // Handed to useTopSheetDrag so the gesture can measure and move the panel.
  panelRef?: RefObject<HTMLDivElement | null>;
  // Spread on the header and grab handle — useTopSheetDrag's handleProps,
  // making both surfaces drag-to-close targets.
  handleProps?: HTMLAttributes<HTMLDivElement>;
}

// The mobile shell's shared top sheet: an Android-style notification shade
// that drops down from under the status bar. One primitive so the dice
// drawer, media player, and timer panels all animate, layer, and dismiss
// identically (KAN-based unification of what used to be three ad-hoc
// surfaces). SoundboardWidget reuses the CSS module but NOT this component:
// wrapping its YT iframe in a different component per shell would remount
// the subtree and kill audio.
export function MobileTopSheet({
  id,
  open,
  onClose,
  title,
  headerActions,
  children,
  scroll = true,
  panelRef,
  handleProps,
}: MobileTopSheetProps) {
  return (
    <>
      <div
        className={styles.backdrop}
        data-open={open}
        aria-hidden="true"
        onClick={onClose}
      />
      {/* data-open drives the slide via a CSS transition on .panel; while a
          drag is in progress useTopSheetDrag overrides it with an inline
          transform, cleared again on release. */}
      <div
        id={id}
        ref={panelRef}
        className={styles.panel}
        data-open={open}
        role="dialog"
        aria-label={title}
        aria-hidden={!open}
        // Off-screen is not out of reach: a closed sheet's buttons and fields
        // stayed in the tab order, so a hardware keyboard or switch access
        // walked into controls nobody could see.
        inert={!open}
      >
        <div className={styles.header} {...handleProps}>
          <h2 className={styles.title}>{title}</h2>
          {headerActions}
          <IconButton label="Close" icon={X} onClick={onClose} />
        </div>

        {scroll ? <div className={styles.scroll}>{children}</div> : children}

        <div className={styles.grabHandle} {...handleProps} />
      </div>
    </>
  );
}
