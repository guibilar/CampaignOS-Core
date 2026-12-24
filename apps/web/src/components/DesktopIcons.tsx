import { useMemo, useState } from "react";
import { Icon } from "@campaignos/ui";

import { useRovingTabIndex } from "../hooks/useRovingTabIndex";
import { visibleWindowCatalog } from "../lib/windowCatalog";
import { useWindowBadges } from "../hooks/useWindowBadges";
import { WindowBadge } from "./WindowBadge";
import { useDesktopWindows } from "../lib/DesktopWindowsContext";
import type { CampaignRole } from "../gql/graphql";
import styles from "./DesktopIcons.module.css";

export interface DesktopIconsProps {
  role?: CampaignRole;
  disabledWindows?: string[];
}

// The catalog windows as desktop shortcuts. A single click (or Enter) opens.
export function DesktopIcons({
  role,
  disabledWindows = [],
}: DesktopIconsProps) {
  const { layout, toggle, restoreWindow, bringToFront, focusWindow } =
    useDesktopWindows();
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const catalog = visibleWindowCatalog(role, disabledWindows);
  const badges = useWindowBadges();
  // "both" because the icons wrap into columns on the wallpaper: up/down reads
  // as the natural direction there, and left/right still works for a single
  // column. One tab stop for the whole set either way.
  const iconIds = useMemo(() => catalog.map((entry) => entry.id), [catalog]);
  const roving = useRovingTabIndex({ ids: iconIds, orientation: "both" });

  function open(id: string) {
    const window = layout[id];
    if (!window || window.hidden) {
      toggle(id);
      return;
    }
    // Already open: opening it again means "show me that window", which for a
    // minimized one is a restore and for a visible one is a raise.
    if (window.minimized) {
      restoreWindow(id);
    } else {
      bringToFront(id);
    }
    // A raise only changes z; without this, focus stayed on the icon and
    // the next Escape went nowhere useful.
    focusWindow(id);
  }

  return (
    <ul
      className={styles.icons}
      role="toolbar"
      aria-label="Desktop shortcuts"
      onKeyDown={roving.handleKeyDown}
    >
      {catalog.map((entry) => (
        // The <li> stays for the layout CSS, but its listitem role isn't
        // valid inside a toolbar — the buttons are the toolbar's items.
        <li key={entry.id} role="none">
          <button
            type="button"
            className={styles.icon}
            // Visual only: the last icon used stays highlighted, the way a
            // desktop leaves its selection. Not aria-pressed — these aren't
            // toggles, and the stale "pressed" was announced on an icon
            // long after the window it opened had closed.
            data-selected={selectedId === entry.id ? "true" : undefined}
            {...roving.itemProps(entry.id)}
            // A <button> already fires onClick for Enter and Space, so this
            // covers keyboard activation too — the explicit onKeyDown that
            // used to sit here duplicated that and, because it called open()
            // without setSelectedId, left a keyboard-opened icon unselected.
            onClick={() => {
              setSelectedId(entry.id);
              open(entry.id);
            }}
          >
            <span className={styles.glyph} aria-hidden="true">
              <Icon icon={entry.icon} size={22} />
            </span>
            <span className={styles.label}>{entry.title}</span>
            {/* After the label, not inside the glyph: the badge carries its
                own aria-label, and DOM order is what decides where that lands
                in the button's accessible name. "Chat, 3 unread messages"
                reads; "3 unread messages Chat" does not. Position is CSS. */}
            <WindowBadge badge={badges[entry.id]} noun="messages" />
          </button>
        </li>
      ))}
    </ul>
  );
}
