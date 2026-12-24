import { CampaignTimer, CampaignTimerId } from "@campaignos/domain";
import type { CampaignTimer as PrismaCampaignTimer } from "@campaignos/database";

export class CampaignTimerMapper {
  static toDomain(record: PrismaCampaignTimer): CampaignTimer {
    // `mode` and `state` are plain text columns, so they arrive as `string`
    // and are parsed (not cast) inside rehydrate — a row written by an older
    // or newer deploy carrying a value this build doesn't know fails loudly
    // here rather than flowing through as a broken timer.
    return CampaignTimer.rehydrate({
      id: CampaignTimerId.fromString(record.id),
      campaignId: record.campaignId,
      label: record.label,
      mode: record.mode,
      state: record.state,
      durationSeconds: record.durationSeconds,
      elapsedSeconds: record.elapsedSeconds,
      startedAt: record.startedAt,
      roundNumber: record.roundNumber,
      visibleToPlayers: record.visibleToPlayers,
      autoAdvanceTurn: record.autoAdvanceTurn,
      createdAt: record.createdAt,
      updatedAt: record.updatedAt,
    });
  }

  static toPersistence(timer: CampaignTimer) {
    return {
      id: timer.Id.toString(),
      campaignId: timer.CampaignId,
      label: timer.Label,
      mode: timer.Mode,
      state: timer.State,
      durationSeconds: timer.DurationSeconds,
      elapsedSeconds: timer.ElapsedSeconds,
      startedAt: timer.StartedAt,
      roundNumber: timer.RoundNumber,
      visibleToPlayers: timer.VisibleToPlayers,
      autoAdvanceTurn: timer.AutoAdvanceTurn,
      createdAt: timer.CreatedAt,
      updatedAt: timer.UpdatedAt,
    };
  }
}
