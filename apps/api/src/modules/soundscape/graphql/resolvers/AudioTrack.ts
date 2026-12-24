import type { AudioTrack as DomainAudioTrack } from "@campaignos/domain";

/**
 * Every field is spelled out because the aggregate exposes capitalized
 * getters (Name, Url) that no default resolver would find, and because dates
 * cross the wire as ISO strings — same shape as Counter's field resolver.
 */
export const AudioTrack = {
  id: (track: DomainAudioTrack) => track.Id.toString(),
  campaignId: (track: DomainAudioTrack) => track.CampaignId,
  name: (track: DomainAudioTrack) => track.Name,
  url: (track: DomainAudioTrack) => track.Url,
  fileName: (track: DomainAudioTrack) => track.FileName,
  mimeType: (track: DomainAudioTrack) => track.MimeType,
  sizeBytes: (track: DomainAudioTrack) => track.SizeBytes,
  durationSeconds: (track: DomainAudioTrack) => track.DurationSeconds,
  createdAt: (track: DomainAudioTrack) => track.CreatedAt.toISOString(),
  updatedAt: (track: DomainAudioTrack) => track.UpdatedAt.toISOString(),
};
