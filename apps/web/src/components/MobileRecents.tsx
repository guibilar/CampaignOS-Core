import { useMemo } from "react";
import { X } from "lucide-react";
import { EmptyState, Icon, IconButton } from "@campaignos/ui";

import { visibleWindowCatalog } from "../lib/windowCatalog";
import { useDesktopWindows } from "../lib/DesktopWindowsContext";
import { buildTaskbarItems } from "../lib/taskbarItems";
import type { CampaignRole } from "../gql/graphql";
import styles from "./MobileRecents.module.css";

export interface MobileRecentsProps {
  role?: CampaignRole;
  disabledWindows?: string[];
  // Apps holding unsaved work (see MobileAppScreen). × asks before closing
  // one of these: it is the one close on the mobile shell, and Back/Home
  // deliberately keep such an app alive.
  unsavedIds?: ReadonlySet<string>;
  // Called once a window has been raised/restored, so the shell drops back
  // to the app screen it now belongs to.
  onSelect: () => void;
}

// Android's task switcher: every window that's open (on the board or
// minimized), one card each, tap to jump to it, "x" to close it outright —
// the one place on the mobile shell an app is actually closed rather than
// backgrounded.
export function MobileRecents({
  role,
  disabledWindows = [],
  unsavedIds,
  onSelect,
}: MobileRecentsProps) {
  const {
    layout,
    dynamicWindows,
    restoreWindow,
    bringToFront,
    toggle,
    closeWindow,
  } = useDesktopWindows();
  const catalog = useMemo(
    () => visibleWindowCatalog(role, disabledWindows, true),
    [role, disabledWindows],
  );

  const items = buildTaskbarItems({ layout, catalog, dynamicWindows });
  const isCatalogId = (id: string) => catalog.some((entry) => entry.id === id);

  function openItem(id: string) {
    if (layout[id]?.minimized) {
      restoreWindow(id);
    } else {
      bringToFront(id);
    }
    onSelect();
  }

  function closeItem(id: string, title: string) {
    if (
      unsavedIds?.has(id) &&
      !window.confirm(`Close ${title}? Unsaved changes will be lost.`)
    ) {
      return;
    }
    if (isCatalogId(id)) {
      toggle(id);
    } else {
      closeWindow(id);
    }
  }

  return (
    <div className={styles.wrap}>
      {items.length === 0 ? (
        <EmptyState>No apps open.</EmptyState>
      ) : (
        <ul className={styles.list}>
          {items.map((item) => (
            <li key={item.id} className={styles.card} data-state={item.state}>
              <button
                type="button"
                className={styles.cardButton}
                onClick={() => openItem(item.id)}
              >
                {item.icon ? (
                  <Icon icon={item.icon} size={20} aria-hidden="true" />
                ) : null}
                <span className={styles.cardTitle}>{item.title}</span>
                {item.state === "minimized" ? (
                  <span className={styles.cardMeta}>Paused</span>
                ) : null}
              </button>
              <IconButton
                label={`Close ${item.title}`}
                icon={X}
                onClick={() => closeItem(item.id, item.title)}
              />
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
