/**
 * The server telling an open desktop that the viewer's access to its campaign
 * just ended: they were removed (or left from another tab), or the campaign
 * was archived.
 *
 * It arrives as the final result of every live subscription on that campaign
 * — an error with extensions.code CAMPAIGN_ACCESS_ENDED, after which the
 * server completes the stream (apps/api graphql/liveOperations.ts). Without
 * this the desktop just went quiet: every channel complete, every window
 * frozen on its last read, with nothing to say why.
 *
 * Reported from the one place every subscription result passes through
 * (urqlClient), into a module store the desktop listens to — the same shape
 * as connectionStatus, for the same reason: the ws client is a module
 * singleton, so a provider would add a mount point without a source of truth.
 */

export const CAMPAIGN_ACCESS_ENDED_CODE = "CAMPAIGN_ACCESS_ENDED";

export type CampaignAccessEndedReason = "REMOVED" | "LEFT" | "ARCHIVED";

export interface CampaignAccessEnded {
  campaignId: string;
  reason: CampaignAccessEndedReason;
}

/** The access-ended signal in one subscription result, if it carries one. */
export function accessEndedFrom(result: unknown): CampaignAccessEnded | null {
  if (typeof result !== "object" || result === null) {
    return null;
  }
  const errors = (result as { errors?: unknown }).errors;
  if (!Array.isArray(errors)) {
    return null;
  }
  for (const error of errors) {
    const extensions = (
      error as {
        extensions?: { code?: unknown; reason?: unknown; campaignId?: unknown };
      }
    )?.extensions;
    if (
      extensions?.code === CAMPAIGN_ACCESS_ENDED_CODE &&
      typeof extensions.campaignId === "string"
    ) {
      return {
        campaignId: extensions.campaignId,
        reason:
          extensions.reason === "ARCHIVED" || extensions.reason === "LEFT"
            ? extensions.reason
            : "REMOVED",
      };
    }
  }
  return null;
}

/** What the dashboard says when it receives a reader sent home. */
export function accessEndedNotice(reason: CampaignAccessEndedReason): string {
  switch (reason) {
    case "ARCHIVED":
      return "This campaign was archived.";
    case "LEFT":
      return "You left this campaign.";
    case "REMOVED":
      return "You were removed from this campaign.";
  }
}

/** A reported signal, stamped so a desktop opened later can ignore it. */
export interface ReportedAccessEnded extends CampaignAccessEnded {
  at: number;
}

export interface CampaignAccessStore {
  subscribe(listener: () => void): () => void;
  /** The most recent access-ended signal, or null. */
  getSnapshot(): ReportedAccessEnded | null;
  report(event: CampaignAccessEnded): void;
}

export function createCampaignAccessStore(
  now: () => number = Date.now,
): CampaignAccessStore {
  let latest: ReportedAccessEnded | null = null;
  const listeners = new Set<() => void>();

  return {
    subscribe(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    getSnapshot() {
      return latest;
    },
    report(event) {
      // Every channel on the campaign delivers the same signal within a few
      // milliseconds; each one re-stamps it, which is harmless — the desktop
      // acts on the first and is gone before the rest matter.
      latest = { ...event, at: now() };
      for (const listener of listeners) listener();
    },
  };
}

export const campaignAccessStore = createCampaignAccessStore();
