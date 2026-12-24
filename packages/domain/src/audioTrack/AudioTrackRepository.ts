import { AudioTrack } from "./AudioTrack";
import { AudioTrackId } from "./AudioTrackId";

/**
 * Storage totals for one campaign's library, read as a pair because they are
 * only ever used together — the quota check needs both the count and the bytes
 * before it can admit an upload, and two round trips to answer one question
 * invites them to disagree.
 */
export interface AudioTrackUsage {
  trackCount: number;
  totalBytes: number;
}

export interface AudioTrackRepository {
  findById(id: AudioTrackId): Promise<AudioTrack | null>;

  findByCampaign(campaignId: string): Promise<AudioTrack[]>;

  usageForCampaign(campaignId: string): Promise<AudioTrackUsage>;

  create(track: AudioTrack): Promise<void>;

  /**
   * Inserts `track` only if `assertWithinQuota` accepts the campaign's
   * current usage, with the read and the insert serialized per campaign —
   * otherwise N parallel uploads each see the same pre-upload totals, each
   * pass, and the library lands N tracks over its cap. `assertWithinQuota`
   * throws to refuse; nothing is written then.
   */
  createWithinQuota(
    track: AudioTrack,
    assertWithinQuota: (usage: AudioTrackUsage) => void,
  ): Promise<void>;

  update(track: AudioTrack): Promise<void>;

  /** Throws NotFoundError when no such track exists (e.g. a concurrent delete won). */
  delete(id: AudioTrackId): Promise<void>;
}
