import { describe, expect, it } from "vitest";

import { formatPosition, hasEndedAt } from "./soundscape";
import type { SoundscapeChannelView } from "./soundscape";

const T0 = Date.parse("2024-01-01T00:00:00Z");
const at = (seconds: number) => T0 + seconds * 1000;

function channel(
  overrides: Partial<SoundscapeChannelView> = {},
): SoundscapeChannelView {
  return {
    id: "channel-1",
    source: "UPLOAD",
    trackId: "track-1",
    videoId: null,
    label: "Rain",
    trackUrl: "/uploads/campaign-1/abc.mp3",
    mixVolume: 1,
    loop: false,
    state: "PLAYING",
    offsetSeconds: 0,
    startedAt: new Date(T0).toISOString(),
    durationSeconds: 30,
    ...overrides,
  } as SoundscapeChannelView;
}

// Mirrors SoundscapeChannel.hasEndedAt in packages/domain. The two have to
// agree: the server has no ENDED state to send, so this derivation is the only
// thing standing between "the track finished" and the mixer replaying it.
describe("hasEndedAt", () => {
  it("is false while the track is still running", () => {
    expect(hasEndedAt(channel(), at(10))).toBe(false);
  });

  it("is true once the playhead reaches the duration", () => {
    expect(hasEndedAt(channel(), at(30))).toBe(true);
    expect(hasEndedAt(channel(), at(500))).toBe(true);
  });

  // A loop has no end to reach, however long it has been going.
  it("is always false for a looping channel", () => {
    expect(hasEndedAt(channel({ loop: true }), at(500))).toBe(false);
  });

  // A YouTube-sourced channel: the server never learns its length.
  it("is always false when the length is unknown", () => {
    expect(hasEndedAt(channel({ durationSeconds: null }), at(500))).toBe(false);
  });

  it("is false for a paused channel parked short of its end", () => {
    expect(
      hasEndedAt(
        channel({ state: "PAUSED", startedAt: null, offsetSeconds: 12 }),
        at(500),
      ),
    ).toBe(false);
  });

  // The banked position is what counts once paused — a channel paused exactly
  // at its end is finished, and pressing play restarts it from the top
  // (SoundscapeChannel.play resets offsetSeconds, which is the server's job).
  it("is true for a paused channel banked at its end", () => {
    expect(
      hasEndedAt(
        channel({ state: "PAUSED", startedAt: null, offsetSeconds: 30 }),
        at(500),
      ),
    ).toBe(true);
  });
});

describe("formatPosition", () => {
  it("reads m:ss under an hour", () => {
    expect(formatPosition(0)).toBe("0:00");
    expect(formatPosition(7)).toBe("0:07");
    expect(formatPosition(75)).toBe("1:15");
    expect(formatPosition(3599)).toBe("59:59");
  });

  // The reason this function grew an hours segment: an ambient bed is
  // routinely an hour or more, and the minutes-only form reported a track
  // 1h 24m in as "84:15".
  it("rolls over into h:mm:ss at an hour", () => {
    expect(formatPosition(3600)).toBe("1:00:00");
    expect(formatPosition(5055)).toBe("1:24:15");
    expect(formatPosition(36061)).toBe("10:01:01");
  });

  // Zero-pads the minutes only once there are hours in front of them, so the
  // common case stays "1:15" rather than "01:15".
  it("pads minutes only when hours precede them", () => {
    expect(formatPosition(305)).toBe("5:05");
    expect(formatPosition(3905)).toBe("1:05:05");
  });

  it("floors fractional seconds", () => {
    expect(formatPosition(75.9)).toBe("1:15");
  });

  it("treats negative and non-finite positions as zero", () => {
    expect(formatPosition(-12)).toBe("0:00");
    expect(formatPosition(Number.NaN)).toBe("0:00");
    expect(formatPosition(Number.POSITIVE_INFINITY)).toBe("0:00");
  });
});
