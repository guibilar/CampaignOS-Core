import {
  AudioTrackId,
  AudioTrackRepository,
  MAX_SOUNDSCAPE_CHANNELS,
  NotFoundError,
  SoundscapeChannel,
  SoundscapeChannelId,
  SoundscapeChannelRepository,
  SoundscapeSource,
  ValidationError,
} from "@campaignos/domain";

export interface AddSoundscapeChannelDto {
  campaignId: string;
  source: SoundscapeSource;
  trackId?: string | null;
  videoId?: string | null;
  label?: string | null;
  mixVolume?: number | null;
  loop?: boolean | null;
}

export interface UpdateSoundscapeChannelDto {
  mixVolume?: number | null;
  loop?: boolean | null;
  label?: string | null;
}

/**
 * The campaign's live mix.
 *
 * Owns the clock: every domain mutator takes `now`, and this is the only
 * place that calls `new Date()`, so the aggregate stays testable without fake
 * timers and two channels touched in one request share an instant.
 */
export class SoundscapeService {
  constructor(
    private readonly repository: SoundscapeChannelRepository,
    private readonly tracks: AudioTrackRepository,
  ) {}

  async listChannels(campaignId: string): Promise<SoundscapeChannel[]> {
    return this.repository.findByCampaign(campaignId);
  }

  async getChannel(id: string): Promise<SoundscapeChannel> {
    const channel = await this.repository.findById(
      SoundscapeChannelId.fromString(id),
    );

    if (!channel) {
      throw new NotFoundError("Soundscape channel not found.");
    }

    return channel;
  }

  async addChannel(dto: AddSoundscapeChannelDto): Promise<SoundscapeChannel> {
    // Read before the serialized section, not in it: that section holds a
    // transaction's connection and the campaign's lock, and a read there takes
    // a second connection from the same pool. A track deleted in between is a
    // foreign-key miss on the insert, which the repository reports as not found.
    const uploadChannel =
      dto.source === "YOUTUBE" ? null : await this.buildUploadChannel(dto);

    // Both rules read the whole mix, so they run under the repository's
    // per-campaign serialization rather than against a read another add
    // could invalidate before this one inserts.
    return this.repository.createSerialized(
      dto.campaignId,
      async (existing) => {
        if (existing.length >= MAX_SOUNDSCAPE_CHANNELS) {
          throw new ValidationError(
            `A campaign can play at most ${MAX_SOUNDSCAPE_CHANNELS} channels at once. Remove one first.`,
          );
        }

        return uploadChannel ?? this.buildYouTubeChannel(dto, existing);
      },
    );
  }

  async updateChannel(
    id: string,
    dto: UpdateSoundscapeChannelDto,
  ): Promise<SoundscapeChannel> {
    return this.transition(id, (channel, now) => {
      if (dto.mixVolume !== undefined && dto.mixVolume !== null) {
        channel.setMixVolume(dto.mixVolume, now);
      }

      if (dto.loop !== undefined && dto.loop !== null) {
        channel.setLoop(dto.loop, now);
      }

      if (dto.label !== undefined && dto.label !== null) {
        channel.rename(dto.label, now);
      }
    });
  }

  async playChannel(id: string): Promise<SoundscapeChannel> {
    return this.transition(id, (channel, now) => channel.play(now));
  }

  async pauseChannel(id: string): Promise<SoundscapeChannel> {
    return this.transition(id, (channel, now) => channel.pause(now));
  }

  async seekChannel(
    id: string,
    positionSeconds: number,
  ): Promise<SoundscapeChannel> {
    return this.transition(id, (channel, now) =>
      channel.seekTo(positionSeconds, now),
    );
  }

  async removeChannel(id: string): Promise<SoundscapeChannel> {
    const channel = await this.getChannel(id);

    if (!(await this.repository.delete(channel.Id))) {
      throw new NotFoundError("Soundscape channel not found.");
    }

    return channel;
  }

  async clearMix(campaignId: string): Promise<number> {
    return this.repository.deleteByCampaign(campaignId);
  }

  /**
   * Drops every channel playing a track, so a library deletion cannot leave
   * one pointing at a file that no longer exists. The FK cascades too — this
   * runs first so the caller can publish the new mix, which a cascade firing
   * inside the database would never let it do.
   */
  async removeChannelsForTrack(trackId: string): Promise<number> {
    return this.repository.deleteByTrack(trackId);
  }

  private async transition(
    id: string,
    mutate: (channel: SoundscapeChannel, now: Date) => void,
  ): Promise<SoundscapeChannel> {
    // Under the channel's row lock, reading the state as committed by any
    // write that got there first — `now` is taken inside it too, so the
    // banked playhead is measured from the state actually being changed.
    const channel = await this.repository.modify(
      SoundscapeChannelId.fromString(id),
      (locked) => mutate(locked, new Date()),
    );

    if (!channel) {
      throw new NotFoundError("Soundscape channel not found.");
    }

    return channel;
  }

  private buildYouTubeChannel(
    dto: AddSoundscapeChannelDto,
    existing: SoundscapeChannel[],
  ): SoundscapeChannel {
    // At most one. Two hidden YouTube players mixing at once is fragile in
    // ways nothing here could compensate for — one YT.Player per container,
    // and background playback of a second hidden iframe is not something the
    // embed API promises. Uploads carry the layers; YouTube is the bed.
    if (existing.some((channel) => channel.Source === "YOUTUBE")) {
      throw new ValidationError(
        "A campaign can only have one YouTube channel in the mix.",
      );
    }

    if (!dto.videoId) {
      throw new ValidationError("A YouTube channel needs a video id.");
    }

    return SoundscapeChannel.create({
      campaignId: dto.campaignId,
      source: "YOUTUBE",
      videoId: dto.videoId,
      label: dto.label?.trim() || "YouTube",
      mixVolume: dto.mixVolume ?? undefined,
      loop: dto.loop ?? undefined,
      // The server never learns a video's length, so there is nothing to wrap
      // or clamp against; the player owns what happens at the end.
      durationSeconds: null,
    });
  }

  private async buildUploadChannel(
    dto: AddSoundscapeChannelDto,
  ): Promise<SoundscapeChannel> {
    if (!dto.trackId) {
      throw new ValidationError("An upload channel needs a track.");
    }

    const track = await this.tracks.findById(
      AudioTrackId.fromString(dto.trackId),
    );

    if (!track) {
      throw new NotFoundError("Audio track not found.");
    }

    // The load-bearing check. Without it a Storyteller could name any track
    // id in the world and have their own campaign's mix serve that file to
    // their table — the uploads route authorizes by the campaign in the path,
    // and this would put another campaign's path there legitimately.
    if (track.CampaignId !== dto.campaignId) {
      throw new NotFoundError("Audio track not found.");
    }

    return SoundscapeChannel.create({
      campaignId: dto.campaignId,
      source: "UPLOAD",
      trackId: track.Id.toString(),
      // Denormalized from the library so the mix renders without a join, and
      // so renaming the library track later does not silently retitle a
      // channel the Storyteller has already labelled for a scene.
      label: dto.label?.trim() || track.Name,
      trackUrl: track.Url,
      mixVolume: dto.mixVolume ?? undefined,
      loop: dto.loop ?? undefined,
      durationSeconds: track.DurationSeconds,
    });
  }
}
