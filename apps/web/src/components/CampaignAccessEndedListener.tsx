import { useEffect, useState, useSyncExternalStore } from "react";
import { useNavigate } from "react-router-dom";

import { accessEndedNotice, campaignAccessStore } from "../lib/campaignAccess";
import { leaveBackGuard } from "../lib/mobileBackGuard";

/** What DashboardPage reads off the navigation that sent the reader home. */
export interface DashboardNoticeState {
  notice?: string;
}

/**
 * Sends the reader to the dashboard, with a notice saying why, when the server
 * reports their access to this campaign has ended (see lib/campaignAccess).
 *
 * Mounted once per campaign desktop, beside the force-open listeners and for
 * the same reason: it has to act whichever window is in front, or none.
 */
export function CampaignAccessEndedListener({
  campaignId,
}: {
  campaignId: string;
}) {
  const navigate = useNavigate();
  // A signal from before this desktop opened belongs to an earlier visit (the
  // reader was removed, re-added, and came back) and must not send them away
  // again.
  const [openedAt] = useState(() => Date.now());
  const ended = useSyncExternalStore(
    campaignAccessStore.subscribe,
    campaignAccessStore.getSnapshot,
    campaignAccessStore.getSnapshot,
  );

  useEffect(() => {
    if (!ended || ended.campaignId !== campaignId || ended.at < openedAt) {
      return;
    }
    const state: DashboardNoticeState = {
      notice: accessEndedNotice(ended.reason),
    };
    // On the mobile shell the current entry is its Back guard; replacing that
    // would leave the lost campaign's own entry under the dashboard, one Back
    // away. Step off the guard first so the replace lands on the campaign.
    leaveBackGuard(() => navigate("/dashboard", { replace: true, state }));
  }, [ended, campaignId, navigate, openedAt]);

  return null;
}
