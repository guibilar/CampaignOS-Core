import { SoundscapeChannel } from "./SoundscapeChannel";
import { SoundscapeChannelId } from "./SoundscapeChannelId";

export interface SoundscapeChannelRepository {
  findById(id: SoundscapeChannelId): Promise<SoundscapeChannel | null>;

  findByCampaign(campaignId: string): Promise<SoundscapeChannel[]>;

  create(channel: SoundscapeChannel): Promise<void>;

  /**
   * Adds a channel with the campaign's other adds held off: `build` sees the
   * mix as it stands while no other add can land, and returns the channel to
   * insert (or throws to refuse). Without it, two adds read the same mix and
   * both passed the channel ceiling and the one-YouTube-channel rule.
   */
  createSerialized(
    campaignId: string,
    build: (existing: SoundscapeChannel[]) => Promise<SoundscapeChannel>,
  ): Promise<SoundscapeChannel>;

  update(channel: SoundscapeChannel): Promise<void>;

  /**
   * Reads, mutates and writes one channel with the row locked, so two writes
   * to the same channel cannot both start from the same read. The plain
   * read-mutate-update this replaces let a volume change in flight write back
   * the PLAYING state a concurrent pause had just replaced. Returns null when
   * the channel no longer exists; anything `mutate` throws aborts the write.
   */
  modify(
    id: SoundscapeChannelId,
    mutate: (channel: SoundscapeChannel) => void,
  ): Promise<SoundscapeChannel | null>;

  /** Returns false when there was nothing left to delete. */
  delete(id: SoundscapeChannelId): Promise<boolean>;

  /** Clears a campaign's whole mix; returns how many channels were removed. */
  deleteByCampaign(campaignId: string): Promise<number>;

  /**
   * Removes every channel pointing at a track, so deleting a library track
   * cannot leave a channel referencing a file that no longer exists.
   */
  deleteByTrack(trackId: string): Promise<number>;
}
