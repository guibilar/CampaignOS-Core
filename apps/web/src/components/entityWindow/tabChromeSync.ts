import { useEffect } from "react";

export interface TabChromeSync {
  fetching: boolean;
  refresh: () => void;
}

export type ReportTabChrome = (sync: TabChromeSync | null) => void;

// The window chrome has exactly one refresh slot and one loading flag, and
// whoever registers last wins — effects run child-first, so EntityWindow's
// own registration (its shared entity record) would silently replace
// whatever the active tab registered for its own data. Tabs report up to the
// shell instead, which combines the two into the single registration the
// chrome accepts: refreshing then refetches both the record and the tab
// looking at it.
//
// `refresh` must be referentially stable (a urql `reexecute` wrapped in
// useCallback) — an identity that changes every render would re-report on
// every render, and the shell's state update would render it again.
export function useReportTabChrome(
  report: ReportTabChrome,
  fetching: boolean,
  refresh: () => void,
) {
  useEffect(() => {
    report({ fetching, refresh });
    return () => report(null);
  }, [report, fetching, refresh]);
}
