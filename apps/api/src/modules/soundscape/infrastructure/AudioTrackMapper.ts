import { AudioTrack, AudioTrackId } from "@campaignos/domain";
import type { AudioTrack as PrismaAudioTrack } from "@campaignos/database";

export class AudioTrackMapper {
  static toDomain(record: PrismaAudioTrack): AudioTrack {
    return AudioTrack.rehydrate({
      id: AudioTrackId.fromString(record.id),
      campaignId: record.campaignId,
      name: record.name,
      url: record.url,
      fileName: record.fileName,
      mimeType: record.mimeType,
      sizeBytes: record.sizeBytes,
      durationSeconds: record.durationSeconds,
      createdAt: record.createdAt,
      updatedAt: record.updatedAt,
    });
  }

  static toPersistence(track: AudioTrack) {
    return {
      id: track.Id.toString(),
      campaignId: track.CampaignId,
      name: track.Name,
      url: track.Url,
      fileName: track.FileName,
      mimeType: track.MimeType,
      sizeBytes: track.SizeBytes,
      durationSeconds: track.DurationSeconds,
      createdAt: track.CreatedAt,
      updatedAt: track.UpdatedAt,
    };
  }
}
