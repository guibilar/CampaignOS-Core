import { createContext, useContext, useMemo } from "react";
import { useParams } from "react-router-dom";
import { useQuery } from "urql";

import { CampaignDocument } from "../gql/graphql";
import type { CampaignRole } from "../gql/graphql";
import { useCampaignRole } from "../hooks/useCampaignRole";

// The one campaign identity every window shares. Before this existed, ~13
// catalog windows each re-derived it by hand — useParams for the id (with a
// defensive `?? ""` on every use), a MeDocument+CampaignDocument pair, a
// members.find for the role and an inline three-role writer check — see
// CampaignDesktopPage already resolves all of
// it once for the shell; the provider hands that single derivation to the
// windows.
export interface CampaignContextValue {
  // Non-empty by construction: CampaignDesktopPage only mounts the provider
  // once the campaign it names has loaded.
  campaignId: string;
  // undefined (not null) to match what members.find yields and what
  // isWritingRole/visibleWindowCatalog already accept.
  role: CampaignRole | undefined;
  isWriter: boolean;
  isScenario: boolean;
  disabledWindows: string[];
  // The plugin/RPG system this campaign declares, or null for "core only".
  // Gates which plugin-owned entity types, relationship types, and themes
  // are offered/accepted here — see EntityFormWindow, ThemeSettingsWindow.
  systemId: string | null | undefined;
}

export const CampaignContext = createContext<CampaignContextValue | null>(null);

// Context when the desktop shell provides it; otherwise a self-derived
// fallback from the route + the shared role hook. The fallback keeps every
// window renderable standalone (tests mount windows directly under a
// MemoryRouter with urql mocked), and costs nothing under the provider: both
// paths run their hooks unconditionally to respect the rules of hooks, but
// the fallback's queries are paused whenever the provider already answered.
//
// The fallback intentionally does NOT fold SCENARIO_HIDDEN_WINDOW_IDS into
// disabledWindows the way CampaignDesktopPage's provider value does —
// importing windowCatalog here would cycle back through every window
// component. In the app windows always render under the provider, so the
// merged list is what they see; the fallback only serves provider-less test
// renders, which feed disabledWindows straight off the mocked campaign.
export function useCampaignContext(): CampaignContextValue {
  const ctx = useContext(CampaignContext);
  const { id } = useParams<{ id: string }>();
  const campaignId = ctx?.campaignId ?? id ?? "";
  const { myRole, isWriter } = useCampaignRole(campaignId, {
    pause: ctx !== null,
  });
  const [{ data }] = useQuery({
    query: CampaignDocument,
    variables: { id: campaignId },
    pause: ctx !== null || !campaignId,
  });
  const kind = data?.campaign?.kind;
  const disabledWindows = data?.campaign?.disabledWindows;
  const systemId = data?.campaign?.systemId;

  const fallback = useMemo<CampaignContextValue>(
    () => ({
      campaignId,
      role: myRole,
      isWriter,
      isScenario: kind === "SCENARIO",
      disabledWindows: disabledWindows ?? [],
      systemId,
    }),
    [campaignId, myRole, isWriter, kind, disabledWindows, systemId],
  );

  return ctx ?? fallback;
}
