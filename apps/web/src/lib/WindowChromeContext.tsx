import { createContext, useContext, useEffect } from "react";
import type { ReactNode } from "react";

export interface WindowChromeApi {
  setLoading: (loading: boolean) => void;
  setOnRefresh: (onRefresh: (() => void) | undefined) => void;
  setTitleBarAction: (action: ReactNode) => void;
  setHasUnsavedChanges: (hasUnsavedChanges: boolean) => void;
}

// DesktopBoard owns the actual <Window> chrome (title bar, loading overlay,
// refresh button — KAN-106) for both catalog and dynamic windows; the
// content mounted inside it owns the query/mutation state those affordances
// need. This is the channel content reports up through, via
// useWindowChromeSync below, instead of DesktopBoard needing to know what's
// inside every window it renders.
export const WindowChromeContext = createContext<WindowChromeApi | null>(null);

// No-op outside a chrome-providing host (a component under test in
// isolation, or content rendered outside both shells — desktop's
// WindowChromeHost and mobile's MobileAppScreen each provide the context) —
// content doesn't need to special-case whether it's actually inside a
// window right now.
const NOOP_CHROME: WindowChromeApi = {
  setLoading: () => {},
  setOnRefresh: () => {},
  setTitleBarAction: () => {},
  setHasUnsavedChanges: () => {},
};

export function useWindowChrome(): WindowChromeApi {
  return useContext(WindowChromeContext) ?? NOOP_CHROME;
}

// Convenience for the common case: report a query's fetching state and an
// optional network-only refetch callback to the enclosing window's chrome
// in one call, instead of wiring setLoading/setOnRefresh separately.
export function useWindowChromeSync(
  isLoading: boolean,
  onRefresh?: () => void,
) {
  const { setLoading, setOnRefresh } = useWindowChrome();

  useEffect(() => {
    setLoading(isLoading);
    // Reset to not-loading on unmount — e.g. a tabbed window (EntityWindow)
    // switching away from the tab reporting isLoading shouldn't leave the
    // chrome stuck showing the overlay for content that's no longer there.
    return () => setLoading(false);
  }, [isLoading, setLoading]);

  useEffect(() => {
    setOnRefresh(() => onRefresh);
    return () => setOnRefresh(undefined);
  }, [onRefresh, setOnRefresh]);
}

// Reports a titlebar control up to the enclosing window's chrome — e.g.
// EntityWindow's "open for player(s)" trigger, which needs to stay visible
// across tab changes rather than living inside one tab's content. Unlike
// isLoading/onRefresh this isn't tied to a single tab, so callers register
// it once from the window's top-level component.
export function useWindowTitleBarAction(action: ReactNode) {
  const { setTitleBarAction } = useWindowChrome();

  useEffect(() => {
    setTitleBarAction(action);
    return () => setTitleBarAction(null);
  }, [action, setTitleBarAction]);
}

// Reports whether the window's content has unsaved changes right now, so
// WindowChromeHost can warn before closing instead of silently discarding
// them (X button / Escape are otherwise a single unconfirmed onClose call —
// see WindowChromeHost.tsx). Content calls this with whatever "dirty" means
// for it; WindowChromeHost doesn't need to know why, only whether to guard
// the close.
export function useWindowUnsavedChanges(hasUnsavedChanges: boolean) {
  const { setHasUnsavedChanges } = useWindowChrome();

  useEffect(() => {
    setHasUnsavedChanges(hasUnsavedChanges);
    return () => setHasUnsavedChanges(false);
  }, [hasUnsavedChanges, setHasUnsavedChanges]);
}
