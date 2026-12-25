import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  AudioTrack,
  MAX_SOUNDSCAPE_CHANNELS,
  NotFoundError,
  SoundscapeChannel,
  ValidationError,
} from "@campaignos/domain";
import type {
  AudioTrackRepository,
  SoundscapeChannelRepository,
} from "@campaignos/domain";
import { SoundscapeService } from "./SoundscapeService";

function makeTrack(campaignId = "campaign-1") {
  return AudioTrack.create({
    campaignId,
    name: "Tavern",
    url: `/uploads/${campaignId}/track.mp3`,
    fileName: "tavern.mp3",
    mimeType: "audio/mpeg",
    sizeBytes: 4096,
    durationSeconds: 128,
  });
}

function makeChannel(
  campaignId = "campaign-1",
  source: "UPLOAD" | "YOUTUBE" = "UPLOAD",
) {
  return SoundscapeChannel.create({
    campaignId,
    source,
    trackId: source === "UPLOAD" ? "track-1" : undefined,
    videoId: source === "YOUTUBE" ? "dQw4w9WgXcQ" : undefined,
    label: "Existing",
    durationSeconds: source === "UPLOAD" ? 100 : null,
  });
}

let channels: SoundscapeChannelRepository;
let tracks: AudioTrackRepository;
let service: SoundscapeService;

beforeEach(() => {
  channels = {
    findById: vi.fn(),
    findByCampaign: vi.fn().mockResolvedValue([]),
    create: vi.fn(),
    // Runs `build` against findByCampaign and inserts through create, so the
    // tests below can keep asserting on both.
    createSerialized: vi.fn(async (campaignId, build) => {
      const channel = await build(await channels.findByCampaign(campaignId));
      await channels.create(channel);
      return channel;
    }),
    update: vi.fn(),
    // The real one holds the row lock; this runs the same read-mutate-write
    // through findById/update so the assertions below keep working.
    modify: vi.fn(async (id, mutate) => {
      const channel = await channels.findById(id);
      if (!channel) return null;
      mutate(channel);
      await channels.update(channel);
      return channel;
    }),
    delete: vi.fn().mockResolvedValue(true),
    deleteByCampaign: vi.fn().mockResolvedValue(0),
    deleteByTrack: vi.fn().mockResolvedValue(0),
  };
  tracks = {
    findById: vi.fn(),
    findByCampaign: vi.fn(),
    usageForCampaign: vi.fn(),
    create: vi.fn(),
    update: vi.fn(),
    delete: vi.fn(),
  };
  service = new SoundscapeService(channels, tracks);
});

describe("SoundscapeService.addChannel", () => {
  it("adds an upload channel labelled and timed from its track", async () => {
    const track = makeTrack();
    vi.mocked(tracks.findById).mockResolvedValue(track);

    const channel = await service.addChannel({
      campaignId: "campaign-1",
      source: "UPLOAD",
      trackId: track.Id.toString(),
    });

    expect(channel.Label).toBe("Tavern");
    expect(channel.DurationSeconds).toBe(128);
    expect(channel.State).toBe("PAUSED");
    expect(channels.create).toHaveBeenCalledWith(channel);
  });

  // The serialized section holds a transaction's connection. A read inside it
  // takes a second one, so enough of these at once starve the pool.
  it("reads the track before entering the serialized section", async () => {
    vi.mocked(tracks.findById).mockResolvedValue(makeTrack());

    await service.addChannel({
      campaignId: "campaign-1",
      source: "UPLOAD",
      trackId: "track-1",
    });

    expect(vi.mocked(tracks.findById).mock.invocationCallOrder[0]).toBeLessThan(
      vi.mocked(channels.createSerialized).mock.invocationCallOrder[0]!,
    );
  });

  it("prefers an explicit label over the track's name", async () => {
    vi.mocked(tracks.findById).mockResolvedValue(makeTrack());

    const channel = await service.addChannel({
      campaignId: "campaign-1",
      source: "UPLOAD",
      trackId: "track-1",
      label: "  Scene 3 — the bar  ",
    });

    // Denormalized on purpose: renaming the library track later must not
    // silently retitle a channel already labelled for a scene.
    expect(channel.Label).toBe("Scene 3 — the bar");
  });

  // The load-bearing check in this file. The uploads route authorizes by the
  // campaign in the path, so a channel pointing at another campaign's track
  // would put a legitimately-authorized path to someone else's file in front
  // of this table.
  it("refuses a track belonging to another campaign", async () => {
    vi.mocked(tracks.findById).mockResolvedValue(makeTrack("campaign-2"));

    await expect(
      service.addChannel({
        campaignId: "campaign-1",
        source: "UPLOAD",
        trackId: "track-1",
      }),
    ).rejects.toThrow(NotFoundError);
    expect(channels.create).not.toHaveBeenCalled();
  });

  it("masks a cross-campaign track as not-found rather than forbidden", async () => {
    vi.mocked(tracks.findById).mockResolvedValue(makeTrack("campaign-2"));

    // Same error as a genuinely missing id: a distinguishable response would
    // turn this into an oracle for which track ids exist elsewhere.
    await expect(
      service.addChannel({
        campaignId: "campaign-1",
        source: "UPLOAD",
        trackId: "track-1",
      }),
    ).rejects.toThrow("Audio track not found.");
  });

  it("rejects an unknown track", async () => {
    vi.mocked(tracks.findById).mockResolvedValue(null);

    await expect(
      service.addChannel({
        campaignId: "campaign-1",
        source: "UPLOAD",
        trackId: "missing",
      }),
    ).rejects.toThrow(NotFoundError);
  });

  it("refuses to exceed the channel ceiling", async () => {
    vi.mocked(channels.findByCampaign).mockResolvedValue(
      Array.from({ length: MAX_SOUNDSCAPE_CHANNELS }, () => makeChannel()),
    );
    vi.mocked(tracks.findById).mockResolvedValue(makeTrack());

    await expect(
      service.addChannel({
        campaignId: "campaign-1",
        source: "UPLOAD",
        trackId: "track-1",
      }),
    ).rejects.toThrow(ValidationError);
    expect(channels.create).not.toHaveBeenCalled();
  });

  describe("YouTube", () => {
    it("adds a YouTube channel with no known duration", async () => {
      const channel = await service.addChannel({
        campaignId: "campaign-1",
        source: "YOUTUBE",
        videoId: "dQw4w9WgXcQ",
      });

      expect(channel.VideoId).toBe("dQw4w9WgXcQ");
      expect(channel.DurationSeconds).toBeNull();
      expect(channel.TrackId).toBeNull();
    });

    // Two hidden YouTube players mixing at once is fragile in ways nothing
    // server-side could compensate for.
    it("allows at most one in the mix", async () => {
      vi.mocked(channels.findByCampaign).mockResolvedValue([
        makeChannel("campaign-1", "YOUTUBE"),
      ]);

      await expect(
        service.addChannel({
          campaignId: "campaign-1",
          source: "YOUTUBE",
          videoId: "other",
        }),
      ).rejects.toThrow(ValidationError);
    });

    it("still allows an upload channel alongside one", async () => {
      vi.mocked(channels.findByCampaign).mockResolvedValue([
        makeChannel("campaign-1", "YOUTUBE"),
      ]);
      vi.mocked(tracks.findById).mockResolvedValue(makeTrack());

      await expect(
        service.addChannel({
          campaignId: "campaign-1",
          source: "UPLOAD",
          trackId: "track-1",
        }),
      ).resolves.toBeDefined();
    });

    it("rejects a YouTube channel with no video id", async () => {
      await expect(
        service.addChannel({ campaignId: "campaign-1", source: "YOUTUBE" }),
      ).rejects.toThrow(ValidationError);
    });
  });
});

describe("SoundscapeService transitions", () => {
  it("plays a channel and persists the anchor", async () => {
    const channel = makeChannel();
    vi.mocked(channels.findById).mockResolvedValue(channel);

    const played = await service.playChannel(channel.Id.toString());

    expect(played.State).toBe("PLAYING");
    expect(played.StartedAt).not.toBeNull();
    expect(channels.update).toHaveBeenCalledWith(channel);
  });

  it("pauses a channel and clears the anchor", async () => {
    const channel = makeChannel();
    channel.play(new Date(Date.now() - 5000));
    vi.mocked(channels.findById).mockResolvedValue(channel);

    const paused = await service.pauseChannel(channel.Id.toString());

    expect(paused.State).toBe("PAUSED");
    expect(paused.StartedAt).toBeNull();
    expect(paused.OffsetSeconds).toBeGreaterThan(0);
  });

  it("seeks", async () => {
    const channel = makeChannel();
    vi.mocked(channels.findById).mockResolvedValue(channel);

    const seeked = await service.seekChannel(channel.Id.toString(), 42);

    expect(seeked.OffsetSeconds).toBe(42);
  });

  it("does not persist a rejected seek", async () => {
    const channel = makeChannel();
    vi.mocked(channels.findById).mockResolvedValue(channel);

    await expect(
      service.seekChannel(channel.Id.toString(), 9999),
    ).rejects.toThrow(ValidationError);
    expect(channels.update).not.toHaveBeenCalled();
  });

  it("throws NotFound for an unknown channel", async () => {
    vi.mocked(channels.findById).mockResolvedValue(null);

    await expect(service.playChannel("missing")).rejects.toThrow(NotFoundError);
  });
});

describe("SoundscapeService.updateChannel", () => {
  it("applies volume, loop and label together", async () => {
    const channel = makeChannel();
    vi.mocked(channels.findById).mockResolvedValue(channel);

    const updated = await service.updateChannel(channel.Id.toString(), {
      mixVolume: 0.3,
      loop: true,
      label: "Rain, heavy",
    });

    expect(updated.MixVolume).toBe(0.3);
    expect(updated.Loop).toBe(true);
    expect(updated.Label).toBe("Rain, heavy");
  });

  // A partial update must not reset the fields it does not mention.
  it("leaves omitted fields alone", async () => {
    const channel = makeChannel();
    channel.setMixVolume(0.5, new Date());
    vi.mocked(channels.findById).mockResolvedValue(channel);

    const updated = await service.updateChannel(channel.Id.toString(), {
      loop: true,
    });

    expect(updated.MixVolume).toBe(0.5);
    expect(updated.Label).toBe("Existing");
  });

  it("accepts a volume of zero rather than treating it as absent", async () => {
    const channel = makeChannel();
    vi.mocked(channels.findById).mockResolvedValue(channel);

    const updated = await service.updateChannel(channel.Id.toString(), {
      mixVolume: 0,
    });

    expect(updated.MixVolume).toBe(0);
  });
});

describe("SoundscapeService.removeChannel", () => {
  it("reports a channel another request already removed as not found, not a 500", async () => {
    const channel = makeChannel();
    vi.mocked(channels.findById).mockResolvedValue(channel);
    vi.mocked(channels.delete).mockResolvedValue(false);

    await expect(service.removeChannel(channel.Id.toString())).rejects.toThrow(
      NotFoundError,
    );
  });
});

describe("SoundscapeService writes go through the locked modify", () => {
  it("updates and transitions through modify, never a bare read-then-update", async () => {
    const channel = makeChannel();
    vi.mocked(channels.findById).mockResolvedValue(channel);

    await service.updateChannel(channel.Id.toString(), { mixVolume: 0.2 });
    await service.pauseChannel(channel.Id.toString());

    expect(channels.modify).toHaveBeenCalledTimes(2);
  });

  it("is not found when the channel vanished before the lock", async () => {
    vi.mocked(channels.modify).mockResolvedValue(null);

    await expect(
      service.updateChannel("missing", { mixVolume: 0.2 }),
    ).rejects.toThrow(NotFoundError);
  });
});

describe("SoundscapeService removal", () => {
  it("clears a campaign's mix", async () => {
    vi.mocked(channels.deleteByCampaign).mockResolvedValue(3);

    expect(await service.clearMix("campaign-1")).toBe(3);
  });

  it("removes the channels playing a deleted track", async () => {
    vi.mocked(channels.deleteByTrack).mockResolvedValue(2);

    expect(await service.removeChannelsForTrack("track-1")).toBe(2);
    expect(channels.deleteByTrack).toHaveBeenCalledWith("track-1");
  });
});
