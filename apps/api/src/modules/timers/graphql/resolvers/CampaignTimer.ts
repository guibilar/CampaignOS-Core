import type { CampaignTimer as DomainCampaignTimer } from "@campaignos/domain";

export const CampaignTimer = {
  id: (timer: DomainCampaignTimer) => timer.Id.toString(),
  campaignId: (timer: DomainCampaignTimer) => timer.CampaignId,
  label: (timer: DomainCampaignTimer) => timer.Label,
  mode: (timer: DomainCampaignTimer) => timer.Mode,
  state: (timer: DomainCampaignTimer) => timer.State,
  durationSeconds: (timer: DomainCampaignTimer) => timer.DurationSeconds,
  // The banked total, deliberately not the live reading — see the field's
  // description in CampaignTimer.graphql and the aggregate's header comment.
  elapsedSeconds: (timer: DomainCampaignTimer) => timer.ElapsedSeconds,
  startedAt: (timer: DomainCampaignTimer) =>
    timer.StartedAt?.toISOString() ?? null,
  roundNumber: (timer: DomainCampaignTimer) => timer.RoundNumber,
  visibleToPlayers: (timer: DomainCampaignTimer) => timer.VisibleToPlayers,
  autoAdvanceTurn: (timer: DomainCampaignTimer) => timer.AutoAdvanceTurn,
  // Resolved per request rather than stamped once at publish time: the point
  // is to give the client the freshest possible anchor for its clock-offset
  // calculation, so it must be read as late as possible — here, not in the
  // service or the pub/sub payload.
  serverNow: () => new Date().toISOString(),
  createdAt: (timer: DomainCampaignTimer) => timer.CreatedAt.toISOString(),
  updatedAt: (timer: DomainCampaignTimer) => timer.UpdatedAt.toISOString(),
};
