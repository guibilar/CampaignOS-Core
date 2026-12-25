import {
  AudioTrack,
  AudioTrackId,
  AudioTrackRepository,
  AudioTrackUsage,
  MAX_AUDIO_TRACK_NAME_LENGTH,
  NotFoundError,
  ValidationError,
  isUploadOwnedBy,
} from "@campaignos/domain";
import type { UploadableFile } from "../../entities/infrastructure/LocalImageStore";
import type { SavedAudioFile } from "../infrastructure/LocalAudioStore";

/**
 * The store, as this service needs it. Declared here rather than imported from
 * LocalAudioStore so the service depends on the capability and not on the
 * local-disk implementation of it — the same shape AttachmentService uses.
 */
export interface AudioFileStore {
  save(campaignId: string, file: UploadableFile): Promise<SavedAudioFile>;
  delete(url: string): Promise<void>;
}

/**
 * Per-campaign library caps.
 *
 * There has never been a storage quota anywhere in this codebase — config/env
 * says so outright, on the grounds that uploads are capped at 5MB each and
 * land on a docker volume nothing prunes. Audio changes that arithmetic: the
 * per-file cap is three times larger and a sound library is the one thing a
 * Storyteller is tempted to bulk-upload. So the caps arrive with the feature
 * rather than after the first full disk.
 *
 * Both halves are needed. A count alone lets 50 x 15MB through; bytes alone
 * lets ten thousand one-second stings through, each of which is a row, a
 * directory entry and a line in the library UI.
 */
export const MAX_TRACKS_PER_CAMPAIGN = 50;
export const MAX_LIBRARY_BYTES = 250 * 1024 * 1024;

export interface UploadAudioTrackDto {
  campaignId: string;
  file: UploadableFile;
  durationSeconds: number;
  name?: string | null;
}

export class AudioTrackService {
  constructor(
    private readonly repository: AudioTrackRepository,
    private readonly fileStore: AudioFileStore,
  ) {}

  async uploadTrack(dto: UploadAudioTrackDto): Promise<AudioTrack> {
    // Pre-flight on the declared size, which is what lets an over-budget
    // upload be refused before its bytes are read. The authoritative charge is
    // the measured one below.
    await this.assertWithinQuota(dto.campaignId, dto.file.size);

    const saved = await this.fileStore.save(dto.campaignId, dto.file);

    // Everything past this point owns bytes on disk that no row references
    // yet. A validation failure in AudioTrack.create is entirely plausible —
    // durationSeconds is client-supplied — so the file is cleaned up rather
    // than left behind, which is the difference between a failed upload and a
    // slow leak against the quota above.
    try {
      // Re-checked (in createWithinQuota below) against what the store actually wrote. `file.size` is a
      // claim: it agrees with the body for a multipart upload, but the row
      // written here is what every future quota check sums, so charging it
      // anything other than the measured length would let the budget drift
      // away from the bytes on disk one upload at a time.
      const track = AudioTrack.create({
        campaignId: dto.campaignId,
        name: dto.name?.trim() || defaultNameFrom(dto.file.name),
        url: saved.url,
        fileName: dto.file.name,
        mimeType: saved.mimeType,
        sizeBytes: saved.sizeBytes,
        // Millisecond precision, not whole seconds: the playhead is wrapped by
        // this period, and a rounded one drifts against the element's real
        // loop by the rounding error on every pass.
        durationSeconds: Math.round(dto.durationSeconds * 1000) / 1000,
      });

      // The authoritative check runs under a per-campaign lock together with
      // the insert. Checked only before it, N parallel uploads into a library
      // one track short of its cap each see the same totals and all land.
      await this.repository.createWithinQuota(track, (usage) =>
        assertUsageWithinQuota(usage, saved.sizeBytes),
      );

      return track;
    } catch (error) {
      await this.fileStore.delete(saved.url).catch(() => {
        // The original failure is the one worth surfacing; a cleanup that
        // itself fails must not mask it.
      });
      throw error;
    }
  }

  async getTrack(id: string): Promise<AudioTrack> {
    const track = await this.repository.findById(AudioTrackId.fromString(id));

    if (!track) {
      throw new NotFoundError("Audio track not found.");
    }

    return track;
  }

  async listByCampaign(campaignId: string): Promise<AudioTrack[]> {
    return this.repository.findByCampaign(campaignId);
  }

  /**
   * The same figures the quota check reads, exposed so the dashboard can show
   * remaining headroom *before* an upload is refused rather than after.
   */
  async usageForCampaign(campaignId: string): Promise<AudioTrackUsage> {
    return this.repository.usageForCampaign(campaignId);
  }

  async renameTrack(id: string, name: string): Promise<AudioTrack> {
    const track = await this.getTrack(id);

    track.rename(name);
    await this.repository.update(track);

    return track;
  }

  /**
   * Row first, then the file — the same order AttachmentService uses, and for
   * the same reason: if the second half fails, an orphaned file on disk is a
   * quota problem, whereas a row pointing at a file that is gone is a broken
   * track in every client's library.
   */
  async deleteTrack(id: string): Promise<AudioTrack> {
    const track = await this.getTrack(id);

    await this.repository.delete(track.Id);
    // Only a file in this campaign's own directory: a track whose url named
    // another campaign's file must not make deleting it a delete of theirs.
    // Best effort: the row is already gone, so a failed unlink must neither
    // report "couldn't delete" for a track that no longer exists nor stop the
    // caller from republishing the mix the delete just changed.
    if (isUploadOwnedBy(track.Url, track.CampaignId)) {
      try {
        await this.fileStore.delete(track.Url);
      } catch (error) {
        console.error(
          "[soundscape] couldn't delete a removed track's file",
          error,
        );
      }
    }

    return track;
  }

  private async assertWithinQuota(
    campaignId: string,
    incomingBytes: number,
  ): Promise<void> {
    assertUsageWithinQuota(
      await this.repository.usageForCampaign(campaignId),
      incomingBytes,
    );
  }
}

function assertUsageWithinQuota(
  usage: AudioTrackUsage,
  incomingBytes: number,
): void {
  if (usage.trackCount >= MAX_TRACKS_PER_CAMPAIGN) {
    throw new ValidationError(
      `This campaign already has the maximum of ${MAX_TRACKS_PER_CAMPAIGN} audio tracks. Delete one to upload another.`,
    );
  }

  if (usage.totalBytes + incomingBytes > MAX_LIBRARY_BYTES) {
    throw new ValidationError(
      "This campaign's audio library is full. Delete a track to free up space.",
    );
  }
}

/**
 * A first label for a freshly uploaded track: the filename without its
 * extension, so "tavern_busy.mp3" arrives as "tavern_busy" rather than as
 * something the Storyteller has to clear before typing. The name is
 * renameable, and fileName keeps the original either way.
 */
function defaultNameFrom(fileName: string): string {
  const withoutExtension = fileName.replace(/\.[^./\\]+$/, "");
  const name = withoutExtension.trim() || fileName.trim();

  // A file name may run to 255 characters but a track name to far fewer, and
  // the web client never sends a name of its own, so an untrimmed default
  // made a long file name an upload that could only fail. Cut on a code point
  // boundary so a truncated emoji isn't split into a lone surrogate, while
  // staying within the domain's limit, which counts UTF-16 units.
  let truncated = "";
  for (const char of name) {
    if (truncated.length + char.length > MAX_AUDIO_TRACK_NAME_LENGTH) break;
    truncated += char;
  }
  return truncated.trim();
}
