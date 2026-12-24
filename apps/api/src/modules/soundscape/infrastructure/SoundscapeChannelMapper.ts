import { SoundscapeChannel, SoundscapeChannelId } from "@campaignos/domain";
import type { SoundscapeChannel as PrismaSoundscapeChannel } from "@campaignos/database";

export class SoundscapeChannelMapper {
  static toDomain(record: PrismaSoundscapeChannel): SoundscapeChannel {
    return SoundscapeChannel.rehydrate({
      id: SoundscapeChannelId.fromString(record.id),
      campaignId: record.campaignId,
      source: record.source,
      trackId: record.trackId,
      videoId: record.videoId,
      label: record.label,
      trackUrl: record.trackUrl,
      mixVolume: record.mixVolume,
      loop: record.loop,
      state: record.state,
      offsetSeconds: record.offsetSeconds,
      startedAt: record.startedAt,
      durationSeconds: record.durationSeconds,
      createdAt: record.createdAt,
      updatedAt: record.updatedAt,
    });
  }

  static toPersistence(channel: SoundscapeChannel) {
    return {
      id: channel.Id.toString(),
      campaignId: channel.CampaignId,
      source: channel.Source,
      trackId: channel.TrackId,
      videoId: channel.VideoId,
      label: channel.Label,
      trackUrl: channel.TrackUrl,
      mixVolume: channel.MixVolume,
      loop: channel.Loop,
      state: channel.State,
      offsetSeconds: channel.OffsetSeconds,
      startedAt: channel.StartedAt,
      durationSeconds: channel.DurationSeconds,
      createdAt: channel.CreatedAt,
      updatedAt: channel.UpdatedAt,
    };
  }
}
