import { useMemo, useState } from "react";
import type { ReactNode } from "react";

import type { WindowChromeApi } from "../lib/WindowChromeContext";

// The chrome-side state one WindowChromeContext host owns — fed by whatever
// content is mounted inside it via useWindowChromeSync and friends. Shared
// by WindowChromeHost (desktop) and MobileAppScreen (mobile), which used to
// each hand-build the memoized api object.
//
// The unsaved-changes flag is tracked on both shells. Mobile used to drop it
// on the premise that Back/Home minimize and so keep edits intact — they
// don't by themselves (a minimized app unmounts); the flag is what tells
// each shell to keep that app's content alive while it's away.
export function useChromeApiState() {
  const [isLoading, setIsLoading] = useState(false);
  const [onRefresh, setOnRefresh] = useState<(() => void) | undefined>(
    undefined,
  );
  const [titleBarAction, setTitleBarAction] = useState<ReactNode>(null);
  const [hasUnsavedChanges, setHasUnsavedChanges] = useState(false);

  // Built once — the setters are stable (useState setters), and this object
  // feeds effects that call back into them, so a fresh object per render
  // would be an infinite loop, not just a perf hit: context propagation
  // bypasses the normal children-reference bailout, so every
  // useWindowChromeSync consumer re-renders, redefines its onRefresh
  // closure, re-fires that effect, and calls setOnRefresh again.
  const chromeApi = useMemo<WindowChromeApi>(
    () => ({
      setLoading: setIsLoading,
      setOnRefresh,
      setTitleBarAction,
      setHasUnsavedChanges,
    }),
    [],
  );

  return { chromeApi, isLoading, onRefresh, titleBarAction, hasUnsavedChanges };
}
