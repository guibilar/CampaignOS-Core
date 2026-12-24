import { createContext, useContext } from "react";

import type { ExplorerPreferencesApi } from "../hooks/useExplorerPreferences";

/**
 * The Explorer's remembered view mode, sort order and open folder.
 *
 * A context for the reason SearchQueryContext is one, plus a stronger one:
 * the state has to outlive the window that reads it. DesktopBoard renders
 * nothing for a minimized window and MobileAppScreen renders only the
 * foreground app, so anything the Explorer holds in its own `useState` is
 * gone the moment you look at something else — which is what made it reopen
 * on Characters every time. CampaignDesktopPage owns the state (it also
 * feeds it to the workspace sync); this file owns only the channel.
 */
export const ExplorerPreferencesContext =
  createContext<ExplorerPreferencesApi | null>(null);

export function useExplorerPreferencesContext(): ExplorerPreferencesApi {
  const value = useContext(ExplorerPreferencesContext);

  if (!value) {
    throw new Error(
      "useExplorerPreferencesContext must be used within an ExplorerPreferencesContext.Provider",
    );
  }

  return value;
}
