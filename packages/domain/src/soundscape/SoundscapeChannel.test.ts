import { describe, expect, it } from "vitest";
import { ValidationError } from "../shared";
import { SoundscapeChannel } from "./SoundscapeChannel";
import { SoundscapeChannelId } from "./SoundscapeChannelId";

const T0 = new Date("2024-01-01T00:00:00Z");
const at = (seconds: number) => new Date(T0.getTime() + seconds * 1000);

function makeChannel(
  overrides: Partial<{
    loop: boolean;
    durationSeconds: number | null;
    mixVolume: number;
  }> = {},
) {
  return SoundscapeChannel.create({
    campaignId: "campaign-1",
    source: "UPLOAD",
    trackId: "track-1",
    label: "Rain",
    loop: overrides.loop,
    durationSeconds:
      overrides.durationSeconds === undefined ? 100 : overrides.durationSeconds,
    mixVolume: overrides.mixVolume,
  });
}

describe("SoundscapeChannel", () => {
  it("starts paused at zero", () => {
    const channel = makeChannel();

    // Added to the mix in order to be heard, but the caller decides when —
    // starting live would need an immediate correction if that wasn't wanted.
    expect(channel.State).toBe("PAUSED");
    expect(channel.OffsetSeconds).toBe(0);
    expect(channel.StartedAt).toBeNull();
    expect(channel.MixVolume).toBe(1);
  });

  describe("positionSecondsAt", () => {
    it("stays at the banked offset while paused", () => {
      const channel = makeChannel();

      expect(channel.positionSecondsAt(at(600))).toBe(0);
    });

    it("advances with real time while playing", () => {
      const channel = makeChannel();
      channel.play(T0);

      expect(channel.positionSecondsAt(at(30))).toBe(30);
    });

    // The whole point of the derived model: two clients asking at the same
    // instant get the same answer without either having been told.
    it("gives the same answer to any caller at the same instant", () => {
      const channel = makeChannel({ durationSeconds: null });
      channel.play(T0);

      expect(channel.positionSecondsAt(at(42))).toBe(
        channel.positionSecondsAt(at(42)),
      );
    });

    it("wraps a looping channel rather than running off the end", () => {
      const channel = makeChannel({ loop: true, durationSeconds: 100 });
      channel.play(T0);

      expect(channel.positionSecondsAt(at(250))).toBe(50);
    });

    it("clamps a non-looping channel at its duration", () => {
      const channel = makeChannel({ durationSeconds: 100 });
      channel.play(T0);

      expect(channel.positionSecondsAt(at(250))).toBe(100);
    });

    it("leaves an unknown duration unwrapped", () => {
      // A YouTube channel: the server never learns the length, so the player
      // owns what happens at the end.
      const channel = SoundscapeChannel.create({
        campaignId: "campaign-1",
        source: "YOUTUBE",
        videoId: "dQw4w9WgXcQ",
        label: "Bed",
      });
      channel.play(T0);

      expect(channel.positionSecondsAt(at(5000))).toBe(5000);
    });

    // A listener whose clock is behind the one that anchored the run must not
    // see the playhead run backwards past what was already banked.
    it("never runs backwards when now precedes startedAt", () => {
      const channel = makeChannel();
      channel.seekTo(20, T0);
      channel.play(at(10));

      expect(channel.positionSecondsAt(T0)).toBe(20);
    });
  });

  describe("play/pause", () => {
    it("banks elapsed time on pause", () => {
      const channel = makeChannel();
      channel.play(T0);
      channel.pause(at(30));

      expect(channel.OffsetSeconds).toBe(30);
      expect(channel.StartedAt).toBeNull();
      expect(channel.positionSecondsAt(at(600))).toBe(30);
    });

    it("resumes from where it was paused", () => {
      const channel = makeChannel();
      channel.play(T0);
      channel.pause(at(30));
      channel.play(at(100));

      expect(channel.positionSecondsAt(at(110))).toBe(40);
    });

    it("banks the wrapped position for a looping channel", () => {
      const channel = makeChannel({ loop: true, durationSeconds: 100 });
      channel.play(T0);
      channel.pause(at(250));

      // Where it sounds, not 250 -- otherwise resuming would be silent.
      expect(channel.OffsetSeconds).toBe(50);
    });

    it("replays a finished channel from the top", () => {
      const channel = makeChannel({ durationSeconds: 100 });
      channel.play(T0);
      channel.pause(at(150));
      channel.play(at(200));

      // Starting at its own end would be inaudible.
      expect(channel.positionSecondsAt(at(210))).toBe(10);
    });

    it("replays a one-shot that ran out while still PLAYING, in one press", () => {
      const channel = makeChannel({ durationSeconds: 100 });
      channel.play(T0);
      channel.play(at(150));

      expect(channel.positionSecondsAt(at(160))).toBe(10);
    });

    it("is idempotent", () => {
      const channel = makeChannel();
      channel.play(T0);
      channel.play(at(50));

      // The second play must not re-anchor and lose the elapsed time.
      expect(channel.positionSecondsAt(at(60))).toBe(60);

      channel.pause(at(60));
      channel.pause(at(90));
      expect(channel.OffsetSeconds).toBe(60);
    });
  });

  describe("hasEndedAt", () => {
    it("is true once a non-looping channel passes its duration", () => {
      const channel = makeChannel({ durationSeconds: 100 });
      channel.play(T0);

      expect(channel.hasEndedAt(at(99))).toBe(false);
      expect(channel.hasEndedAt(at(100))).toBe(true);
    });

    it("is never true for a looping channel", () => {
      const channel = makeChannel({ loop: true, durationSeconds: 100 });
      channel.play(T0);

      expect(channel.hasEndedAt(at(10_000))).toBe(false);
    });

    it("is never true without a known duration", () => {
      const channel = makeChannel({ durationSeconds: null });
      channel.play(T0);

      expect(channel.hasEndedAt(at(10_000))).toBe(false);
    });
  });

  describe("seekTo", () => {
    it("moves a paused channel's playhead", () => {
      const channel = makeChannel();
      channel.seekTo(42, T0);

      expect(channel.positionSecondsAt(at(100))).toBe(42);
    });

    // Without re-anchoring, elapsed time since the old startedAt would be
    // added on top of the position just set.
    it("re-anchors a playing channel", () => {
      const channel = makeChannel({ durationSeconds: null });
      channel.play(T0);
      channel.seekTo(10, at(30));

      expect(channel.positionSecondsAt(at(40))).toBe(20);
    });

    it("rejects a negative position", () => {
      expect(() => makeChannel().seekTo(-1, T0)).toThrow(ValidationError);
    });

    it("rejects seeking past a known duration", () => {
      expect(() =>
        makeChannel({ durationSeconds: 100 }).seekTo(101, T0),
      ).toThrow(ValidationError);
    });
  });

  describe("setLoop", () => {
    // Wrapping changes what the position means, so the anchor has to be
    // rebanked or the playhead jumps the instant the flag flips.
    it("does not move the playhead when enabling loop mid-play", () => {
      const channel = makeChannel({ loop: false, durationSeconds: 100 });
      channel.play(T0);
      const before = channel.positionSecondsAt(at(50));

      channel.setLoop(true, at(50));

      expect(channel.positionSecondsAt(at(50))).toBe(before);
    });

    it("does not move the playhead when disabling loop mid-play", () => {
      const channel = makeChannel({ loop: true, durationSeconds: 100 });
      channel.play(T0);
      const before = channel.positionSecondsAt(at(250));

      channel.setLoop(false, at(250));

      expect(channel.positionSecondsAt(at(250))).toBe(before);
    });

    // A finished sting is still stored PLAYING (the end is derived). Banking
    // its position and re-anchoring would wrap it to zero under loop and
    // restart it for the whole table.
    it("keeps a finished one-shot silent when loop is turned on", () => {
      const channel = makeChannel({ loop: false, durationSeconds: 10 });
      channel.play(T0);
      expect(channel.hasEndedAt(at(30))).toBe(true);

      channel.setLoop(true, at(30));

      expect(channel.Loop).toBe(true);
      expect(channel.State).toBe("PAUSED");
      expect(channel.IsPlaying).toBe(false);
      expect(channel.StartedAt).toBeNull();
      expect(channel.OffsetSeconds).toBe(10);
      // Parked, not running: the reading no longer advances with time.
      expect(channel.positionSecondsAt(at(35))).toBe(
        channel.positionSecondsAt(at(90)),
      );
    });

    it("keeps a still-playing one-shot playing at its position when loop is turned on", () => {
      const channel = makeChannel({ loop: false, durationSeconds: 10 });
      channel.play(T0);

      channel.setLoop(true, at(4));

      expect(channel.State).toBe("PLAYING");
      expect(channel.positionSecondsAt(at(4))).toBe(4);
      expect(channel.positionSecondsAt(at(7))).toBe(7);
    });

    it("can replay a finished one-shot after loop was turned on", () => {
      const channel = makeChannel({ loop: false, durationSeconds: 10 });
      channel.play(T0);
      channel.setLoop(true, at(30));

      channel.play(at(40));

      expect(channel.State).toBe("PLAYING");
      expect(channel.positionSecondsAt(at(43))).toBe(3);
    });
  });

  describe("setMixVolume", () => {
    it.each([0, 0.5, 1])("accepts %s", (volume) => {
      const channel = makeChannel();
      channel.setMixVolume(volume, T0);

      expect(channel.MixVolume).toBe(volume);
    });

    it.each([-0.1, 1.1, Number.NaN, Number.POSITIVE_INFINITY])(
      "rejects %s",
      (volume) => {
        expect(() => makeChannel().setMixVolume(volume, T0)).toThrow(
          ValidationError,
        );
      },
    );
  });

  describe("source reference", () => {
    it("rejects an upload channel with no track", () => {
      expect(() =>
        SoundscapeChannel.create({
          campaignId: "campaign-1",
          source: "UPLOAD",
          label: "Rain",
        }),
      ).toThrow(ValidationError);
    });

    it("rejects a YouTube channel with no video id", () => {
      expect(() =>
        SoundscapeChannel.create({
          campaignId: "campaign-1",
          source: "YOUTUBE",
          label: "Bed",
        }),
      ).toThrow(ValidationError);
    });

    // Both set would leave every reader free to pick, and the two could drift
    // into disagreeing about what is playing.
    it("rejects a channel carrying both a track and a video", () => {
      expect(() =>
        SoundscapeChannel.create({
          campaignId: "campaign-1",
          source: "UPLOAD",
          trackId: "track-1",
          videoId: "dQw4w9WgXcQ",
          label: "Rain",
        }),
      ).toThrow(ValidationError);
    });
  });

  describe("rehydrate", () => {
    const base = {
      id: SoundscapeChannelId.create(),
      campaignId: "campaign-1",
      source: "UPLOAD",
      trackId: "track-1",
      videoId: null,
      label: "Rain",
      mixVolume: 0.8,
      loop: true,
      state: "PAUSED",
      offsetSeconds: 12,
      startedAt: null,
      durationSeconds: 100,
      createdAt: T0,
      updatedAt: T0,
    };

    it("round-trips a stored channel", () => {
      const channel = SoundscapeChannel.rehydrate(base);

      expect(channel.MixVolume).toBe(0.8);
      expect(channel.Loop).toBe(true);
      expect(channel.OffsetSeconds).toBe(12);
    });

    // The invariant that makes the derived model safe: a playing channel with
    // no anchor has nothing to count from, and a paused one with a stale
    // anchor would resume from the wrong instant.
    it("rejects PLAYING without a start time", () => {
      expect(() =>
        SoundscapeChannel.rehydrate({
          ...base,
          state: "PLAYING",
          startedAt: null,
        }),
      ).toThrow(ValidationError);
    });

    it("rejects PAUSED with a start time", () => {
      expect(() =>
        SoundscapeChannel.rehydrate({
          ...base,
          state: "PAUSED",
          startedAt: T0,
        }),
      ).toThrow(ValidationError);
    });

    it.each(["SHOUTCAST", "", "upload"])(
      "rejects unknown source %s",
      (source) => {
        expect(() => SoundscapeChannel.rehydrate({ ...base, source })).toThrow(
          ValidationError,
        );
      },
    );

    it("rejects an unknown state", () => {
      expect(() =>
        SoundscapeChannel.rehydrate({ ...base, state: "STOPPED" }),
      ).toThrow(ValidationError);
    });

    // The column was added after the table and a channel with no url is
    // merely silent (the mixer skips it), so this has to stay readable.
    it.each([null, undefined, ""])(
      "accepts an absent trackUrl (%s)",
      (trackUrl) => {
        expect(() =>
          SoundscapeChannel.rehydrate({ ...base, trackUrl }),
        ).not.toThrow();
      },
    );
  });

  // This string becomes an <audio src> in every member's browser, so it gets
  // the same treatment AudioTrack gives the library row it was copied from.
  describe("trackUrl", () => {
    const upload = (trackUrl: string) =>
      SoundscapeChannel.create({
        campaignId: "campaign-1",
        source: "UPLOAD",
        trackId: "track-1",
        label: "Rain",
        trackUrl,
      });

    it("accepts a path in the channel's own campaign directory", () => {
      expect(() => upload("/uploads/campaign-1/rain.mp3")).not.toThrow();
    });

    it("rejects an off-origin url", () => {
      expect(() => upload("https://attacker.tld/beacon.mp3")).toThrow(
        ValidationError,
      );
    });

    it("rejects a traversal segment", () => {
      expect(() =>
        upload("/uploads/campaign-1/../campaign-2/rain.mp3"),
      ).toThrow(ValidationError);
    });

    // The one that matters: deleting a track unlinks the file its url names,
    // so a url pointing into another campaign's directory is the shape that
    // turns a delete into a cross-campaign primitive.
    it("rejects another campaign's uploads directory", () => {
      expect(() => upload("/uploads/campaign-2/rain.mp3")).toThrow(
        ValidationError,
      );
    });
  });

  // Unbounded, this was the only field on the aggregate with no ceiling —
  // `label` is capped at 120 and the column is TEXT, so a manager could park
  // megabytes here and have the whole mix re-broadcast on every change.
  describe("videoId", () => {
    const youtube = (videoId: string) =>
      SoundscapeChannel.create({
        campaignId: "campaign-1",
        source: "YOUTUBE",
        videoId,
        label: "Bed",
      });

    it("accepts a canonical 11-character id", () => {
      expect(() => youtube("dQw4w9WgXcQ")).not.toThrow();
    });

    it.each([
      ["too short", "abc"],
      ["too long", "dQw4w9WgXcQextra"],
      ["illegal characters", "dQw4w9WgXc<"],
      ["megabytes of it", "a".repeat(100_000)],
    ])("rejects a video id that is %s", (_why, videoId) => {
      expect(() => youtube(videoId)).toThrow(ValidationError);
    });
  });
});
