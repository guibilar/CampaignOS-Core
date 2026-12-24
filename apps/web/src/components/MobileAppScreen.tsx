import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { ReactNode } from "react";
import { ErrorBoundary, IconButton } from "@campaignos/ui";
import { ArrowLeft, RefreshCw } from "lucide-react";

import { ShellErrorFallback } from "./ShellErrorFallback";
import { useChromeApiState } from "../hooks/useChromeApiState";
import { useReportHasUnsaved } from "../hooks/useReportHasUnsaved";
import { visibleWindowCatalog } from "../lib/windowCatalog";
import { useDesktopWindows } from "../lib/DesktopWindowsContext";
import { WindowChromeContext } from "../lib/WindowChromeContext";
import { activeWindowId } from "../lib/taskbarItems";
import type { CampaignRole } from "../gql/graphql";
import styles from "./MobileAppScreen.module.css";

export interface MobileAppScreenProps {
  role?: CampaignRole;
  disabledWindows?: string[];
  // False while Home or Recents is showing. The screen stays mounted then
  // anyway, so an app holding unsaved work can stay alive behind them.
  visible?: boolean;
  // Whether any app currently holds unsaved work — lifted for the shell
  // swap and the leave-the-page guards, which live above this screen.
  onUnsavedChange?: (hasUnsaved: boolean) => void;
  // Which apps hold unsaved work, by window id — for Recents, whose × closes
  // an app outright and has to ask first when that would drop a draft.
  onUnsavedIdsChange?: (ids: ReadonlySet<string>) => void;
  // Called after an app bar's Back has minimized its app — the shell uses it
  // to move focus off the Back button, which has just been hidden with the
  // rest of the app.
  onAppBack?: (id: string) => void;
}

// Marks the heading the shell moves focus to after an app bar's Back: this
// screen's app titles and MobileHome's campaign name.
export const SHELL_HEADING_ATTRIBUTE = "data-shell-heading";

// The foreground "app": whichever window is on top of the shared layout,
// full-screen — a phone has no room for overlapping windows, but it shares
// the state, so raising a window from MobileHome or MobileRecents is what
// switches the app shown here. Back doesn't close it — same as leaving an
// Android app — it minimizes, so returning to it (from the grid or Recents)
// resumes exactly where it was.
//
// "Resumes exactly where it was" used to be a promise only the layout kept:
// the app's content unmounted the moment it left the foreground, so a
// half-written note or entity form came back empty, with no warning. An app
// that reports unsaved changes now keeps its own slot, mounted but hidden
// and inert, until it comes back or is closed from Recents. Every other app
// still unmounts when it leaves, as before.
//
// Each slot is also its app's WindowChromeHost. Content reports its fetching
// state, a refetch callback and any title-bar control up through
// WindowChromeContext (KAN-106/110). That refresh is also mobile's only way
// to refetch at all: the shell disables the browser's pull-to-refresh on
// purpose (see index.css), since a full reload here costs the whole
// session's window state.
export function MobileAppScreen({
  role,
  disabledWindows = [],
  visible = true,
  onUnsavedChange,
  onUnsavedIdsChange,
  onAppBack,
}: MobileAppScreenProps) {
  const { layout, dynamicWindows, minimize } = useDesktopWindows();
  // See DesktopBoard for the same join: `disabledWindows` arrives from a
  // GraphQL result, so it's a new array whenever the campaign query updates.
  const disabledKey = disabledWindows.join(",");
  const catalog = useMemo(
    () =>
      visibleWindowCatalog(
        role,
        disabledKey ? disabledKey.split(",") : [],
        true,
      ),
    [role, disabledKey],
  );
  // Built once per catalog rather than on every render of this screen:
  // re-rendering MobileAppScreen (the layout changing, a sibling updating)
  // otherwise rebuilt each app's element tree from scratch.
  const catalogContent = useMemo(
    () => new Map(catalog.map((entry) => [entry.id, entry.render()])),
    [catalog],
  );

  const canShow = (id: string) =>
    catalog.some((entry) => entry.id === id) || id in dynamicWindows;
  const activeId = visible ? activeWindowId({ layout, canShow }) : undefined;

  const [unsavedIds, setUnsavedIds] = useState<ReadonlySet<string>>(
    () => new Set(),
  );
  const reportUnsavedChanges = useCallback(
    (id: string, hasUnsavedChanges: boolean) => {
      setUnsavedIds((current) => {
        if (current.has(id) === hasUnsavedChanges) {
          return current;
        }
        const next = new Set(current);
        if (hasUnsavedChanges) {
          next.add(id);
        } else {
          next.delete(id);
        }
        return next;
      });
    },
    [],
  );

  useReportHasUnsaved(unsavedIds.size > 0, onUnsavedChange);
  useEffect(() => {
    onUnsavedIdsChange?.(unsavedIds);
  }, [unsavedIds, onUnsavedIdsChange]);

  // The foreground app, then every other open app still holding unsaved
  // work. A window closed from Recents is gone from the layout (or hidden),
  // so it drops out here and its draft goes with it — that close is a
  // deliberate, labelled action.
  const slotIds = [
    ...(activeId ? [activeId] : []),
    ...[...unsavedIds].filter(
      (id) =>
        id !== activeId &&
        canShow(id) &&
        layout[id] !== undefined &&
        !layout[id]!.hidden,
    ),
  ];

  return (
    <>
      {slotIds.map((id) => {
        const catalogEntry = catalog.find((entry) => entry.id === id);
        const dynamicEntry = dynamicWindows[id];
        return (
          // Keyed by window id: without a key, switching the foreground app
          // reused the previous app's component instance with new props, so
          // an entity window kept the last one's open editors and drafts — and
          // Save wrote them to the new entity.
          <MobileAppSlot
            key={id}
            id={id}
            title={catalogEntry?.title ?? dynamicEntry?.title ?? ""}
            hidden={id !== activeId}
            onBack={(backId) => {
              minimize(backId);
              onAppBack?.(backId);
            }}
            onUnsavedChangesChange={reportUnsavedChanges}
          >
            {catalogEntry ? catalogContent.get(id) : dynamicEntry?.content}
          </MobileAppSlot>
        );
      })}
    </>
  );
}

interface MobileAppSlotProps {
  id: string;
  title: string;
  hidden: boolean;
  onBack: (id: string) => void;
  onUnsavedChangesChange: (id: string, hasUnsavedChanges: boolean) => void;
  children: ReactNode;
}

function MobileAppSlot({
  id,
  title,
  hidden,
  onBack,
  onUnsavedChangesChange,
  children,
}: MobileAppSlotProps) {
  const { chromeApi, isLoading, onRefresh, titleBarAction, hasUnsavedChanges } =
    useChromeApiState();
  const reportRef = useRef(onUnsavedChangesChange);
  useEffect(() => {
    reportRef.current = onUnsavedChangesChange;
  });
  useEffect(() => {
    reportRef.current(id, hasUnsavedChanges);
  }, [id, hasUnsavedChanges]);
  useEffect(() => () => reportRef.current(id, false), [id]);

  return (
    <div className={styles.wrap} hidden={hidden} inert={hidden}>
      <div className={styles.appBar}>
        <IconButton label="Back" icon={ArrowLeft} onClick={() => onBack(id)} />
        <h2
          className={styles.title}
          tabIndex={-1}
          {...{ [SHELL_HEADING_ATTRIBUTE]: "" }}
        >
          {title}
        </h2>
        {titleBarAction}
        {onRefresh ? (
          <IconButton
            label={`Refresh ${title}`}
            icon={RefreshCw}
            variant="ghost"
            onClick={onRefresh}
            disabled={isLoading}
          />
        ) : null}
      </div>
      {/* Indeterminate, and pinned under the bar rather than the desktop's
          full-content overlay: a phone shows one app at a time, so dimming
          all of it to say "refetching" hides the very thing being
          refreshed. aria-hidden because the content's own live regions
          already announce the state change. */}
      <div
        className={styles.loadingBar}
        data-loading={isLoading}
        aria-hidden="true"
      />
      <div className={styles.body}>
        {/* Same boundary the desktop's WindowChromeHost puts around window
            content, and needed more here: a plugin sheet or a map throwing
            during render took down the whole shell — nav bar included —
            leaving no way back. Keyed on the title so reopening one that
            broke starts clean. */}
        <ErrorBoundary
          resetKey={title}
          fallback={(error, reset) => (
            <ShellErrorFallback noun="app" error={error} onRetry={reset} />
          )}
        >
          <WindowChromeContext.Provider value={chromeApi}>
            {children}
          </WindowChromeContext.Provider>
        </ErrorBoundary>
      </div>
    </div>
  );
}
