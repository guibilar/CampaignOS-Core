import type { SoundscapeChannel as DomainSoundscapeChannel } from "@campaignos/domain";
import type { SoundscapeView } from "./publishSoundscape";

export const Soundscape = {
  campaignId: (view: SoundscapeView) => view.campaignId,
  channels: (view: SoundscapeView) => view.channels,
  maxChannels: (view: SoundscapeView) => view.maxChannels,
  /**
   * Resolved per response rather than carried on the view, so a payload that
   * sat in a queue reports when it was *read*, not when it was published.
   * This is what the client subtracts from its own clock to render the
   * derived playhead from server time — see CampaignTimer.serverNow.
   */
  serverNow: () => new Date().toISOString(),
};

export const SoundscapeChannel = {
  id: (channel: DomainSoundscapeChannel) => channel.Id.toString(),
  campaignId: (channel: DomainSoundscapeChannel) => channel.CampaignId,
  source: (channel: DomainSoundscapeChannel) => channel.Source,
  trackId: (channel: DomainSoundscapeChannel) => channel.TrackId,
  videoId: (channel: DomainSoundscapeChannel) => channel.VideoId,
  label: (channel: DomainSoundscapeChannel) => channel.Label,
  trackUrl: (channel: DomainSoundscapeChannel) => channel.TrackUrl,
  mixVolume: (channel: DomainSoundscapeChannel) => channel.MixVolume,
  loop: (channel: DomainSoundscapeChannel) => channel.Loop,
  state: (channel: DomainSoundscapeChannel) => channel.State,
  offsetSeconds: (channel: DomainSoundscapeChannel) => channel.OffsetSeconds,
  startedAt: (channel: DomainSoundscapeChannel) =>
    channel.StartedAt?.toISOString() ?? null,
  durationSeconds: (channel: DomainSoundscapeChannel) =>
    channel.DurationSeconds,
  createdAt: (channel: DomainSoundscapeChannel) =>
    channel.CreatedAt.toISOString(),
  updatedAt: (channel: DomainSoundscapeChannel) =>
    channel.UpdatedAt.toISOString(),
};
