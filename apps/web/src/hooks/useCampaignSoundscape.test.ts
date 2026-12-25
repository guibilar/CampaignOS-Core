import { act, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useQuery, useSubscription } from "urql";

import {
  DRIFT_RECONCILE_MS,
  MAX_STORED_TRIMS,
  useCampaignSoundscape,
  withTrim,
} from "./useCampaignSoundscape";
import { hasEndedAt } from "../lib/soundscape";
import type { SoundscapeChannelView } from "../lib/soundscape";
import {
  CampaignSoundscapeDocument,
  OnSoundscapeChangedDocument,
} from "../gql/graphql";

vi.mock("urql", async (importOriginal) => {
  const actual = await importOriginal<typeof import("urql")>();
  return { ...actual, useQuery: vi.fn(), useSubscription: vi.fn() };
});

const reconcile = vi.fn();
const unlock = vi.fn().mockResolvedValue(undefined);
const disposeAll = vi.fn();

vi.mock("../lib/audioMixer", () => ({
  AudioMixer: class {
    reconcile = reconcile;
    unlock = unlock;
    disposeAll = disposeAll;
    get isBlocked() {
      return false;
    }
  },
}));

// The server's instant. Deliberately far from the local clock below, so any
// test that asserts which one reached the mixer cannot pass by coincidence.
const SERVER_NOW = Date.parse("2026-06-01T12:00:00.000Z");
const LOCAL_NOW = SERVER_NOW - 90_000;

function channel(overrides: Record<string, unknown> = {}) {
  return {
    id: "channel-1",
    source: "UPLOAD",
    trackId: "track-1",
    videoId: null,
    label: "Thunder",
    trackUrl: "/uploads/camp-1/abc.mp3",
    mixVolume: 1,
    loop: true,
    state: "PLAYING",
    offsetSeconds: 0,
    startedAt: new Date(SERVER_NOW - 30_000).toISOString(),
    durationSeconds: 600,
    ...overrides,
  };
}

function setupMocks(
  channels: ReturnType<typeof channel>[],
  { stale = false, serverNow = SERVER_NOW } = {},
) {
  vi.mocked(useQuery).mockImplementation(((args: { query: unknown }) => {
    if (args.query === CampaignSoundscapeDocument) {
      return [
        {
          data: {
            campaignSoundscape: {
              campaignId: "camp-1",
              serverNow: new Date(serverNow).toISOString(),
              maxChannels: 8,
              channels,
            },
          },
          fetching: false,
          stale,
        },
        vi.fn(),
      ];
    }
    throw new Error("Unexpected query in test");
  }) as never);

  vi.mocked(useSubscription).mockImplementation(((args: { query: unknown }) => {
    if (args.query === OnSoundscapeChangedDocument) {
      return [{ data: undefined, fetching: false, stale: false }, vi.fn()];
    }
    throw new Error("Unexpected subscription in test");
  }) as never);
}

/**
 * The state before the first read answers: no mix, and — the part that
 * matters — no `serverNow`, so no clock correction has been applied yet.
 */
function setupPendingMocks() {
  setupMocks([]);
  vi.mocked(useQuery).mockImplementation((() => [
    { data: undefined, fetching: true, stale: false },
    vi.fn(),
  ]) as never);
}

beforeEach(() => {
  vi.clearAllMocks();
  window.localStorage.clear();
  vi.useFakeTimers();
  vi.setSystemTime(LOCAL_NOW);
});

afterEach(() => {
  vi.useRealTimers();
});

describe("useCampaignSoundscape", () => {
  // The reported bug: joining a campaign whose mix was already running
  // started playing sound nobody at that browser had asked for.
  describe("joining the mix", () => {
    it("does not touch the mixer on mount, even with a channel playing", () => {
      setupMocks([channel()]);

      const { result } = renderHook(() =>
        useCampaignSoundscape("camp-1", { drive: true }),
      );

      expect(result.current.joined).toBe(false);
      expect(reconcile).not.toHaveBeenCalled();
    });

    it("still reports the mix, so the listener can see what is playing", () => {
      setupMocks([channel()]);

      const { result } = renderHook(() =>
        useCampaignSoundscape("camp-1", { drive: true }),
      );

      expect(result.current.channels).toHaveLength(1);
      expect(result.current.channels[0]?.label).toBe("Thunder");
    });

    it("plays once the listener opts in", () => {
      setupMocks([channel()]);

      const { result } = renderHook(() =>
        useCampaignSoundscape("camp-1", { drive: true }),
      );
      act(() => result.current.enableSound());

      expect(result.current.joined).toBe(true);
      // unlock() is the gesture-time path; reconcile follows from `joined`.
      expect(unlock).toHaveBeenCalled();
      expect(reconcile).toHaveBeenCalled();
    });

    it("keeps playing later changes without asking again", () => {
      setupMocks([channel()]);

      const { result, rerender } = renderHook(() =>
        useCampaignSoundscape("camp-1", { drive: true }),
      );
      act(() => result.current.enableSound());
      reconcile.mockClear();

      setupMocks([channel({ id: "channel-2", label: "Rain" })]);
      rerender();

      expect(reconcile).toHaveBeenCalled();
    });
  });

  // Reconcile only ran on a change, so a stalled or drifting element stayed
  // out of step with the table until the Storyteller next touched anything.
  describe("drift correction between changes", () => {
    it("re-reconciles periodically while joined and something is sounding", () => {
      setupMocks([channel()]);
      const { result } = renderHook(() =>
        useCampaignSoundscape("camp-1", { drive: true }),
      );
      act(() => result.current.enableSound());
      reconcile.mockClear();

      act(() => {
        vi.advanceTimersByTime(DRIFT_RECONCILE_MS);
      });

      expect(reconcile).toHaveBeenCalledTimes(1);
    });

    it("leaves a finished one-shot alone: nothing is sounding", () => {
      setupMocks([
        channel({
          loop: false,
          durationSeconds: 5,
          startedAt: new Date(SERVER_NOW - 60_000).toISOString(),
        }),
      ]);
      const { result } = renderHook(() =>
        useCampaignSoundscape("camp-1", { drive: true }),
      );
      act(() => result.current.enableSound());
      reconcile.mockClear();

      act(() => {
        vi.advanceTimersByTime(DRIFT_RECONCILE_MS);
      });

      expect(reconcile).not.toHaveBeenCalled();
    });
  });

  // The clock the mixer reconciles against decides both where a channel is
  // seeked to and — through hasEndedAt — whether it is treated as finished
  // at all. It has to be the server's, not this machine's, and it has to be
  // NOW rather than whenever the last payload happened to be cut: reconcile
  // runs on a level this listener moved, not only on a new payload.
  describe("the reconcile clock", () => {
    it("uses the server's instant from the payload, not the local clock", () => {
      setupMocks([channel()]);

      const { result } = renderHook(() =>
        useCampaignSoundscape("camp-1", { drive: true }),
      );
      act(() => result.current.enableSound());

      const nowArgs = reconcile.mock.calls.map((call) => call[1] as number);
      expect(nowArgs.length).toBeGreaterThan(0);

      for (const now of nowArgs) {
        // Within a second of the server's instant, and nowhere near the
        // local clock 90s behind it. Before this, the first reconcile after
        // a payload landed ran on the uncorrected local clock, because the
        // correction is applied from an effect that had not run yet.
        expect(Math.abs(now - SERVER_NOW)).toBeLessThan(1000);
      }
    });

    // The same property stated where an effect-applied correction genuinely
    // cannot reach it: on the commit a payload first lands there has been no
    // chance to apply one, and the reconcile effect has no reason to re-run
    // when it arrives a commit later. Whatever the mixer is handed there has
    // to be server time already.
    it("is on server time for the first reconcile after a payload lands", () => {
      setupPendingMocks();

      const { result, rerender } = renderHook(() =>
        useCampaignSoundscape("camp-1", { drive: true }),
      );
      act(() => result.current.enableSound());
      reconcile.mockClear();

      setupMocks([channel()]);
      rerender();

      const now = reconcile.mock.calls.at(-1)?.[1] as number;
      expect(Math.abs(now - SERVER_NOW)).toBeLessThan(1000);
      // And nowhere near this machine's clock, which is 90 seconds behind and
      // has had no correction applied to it at this point.
      expect(Math.abs(now - LOCAL_NOW)).toBeGreaterThan(60_000);
    });

    // The other half, and the one the payload's own instant got wrong. The
    // server only sends a payload when the mix changes, so between mutations
    // its `serverNow` is frozen while real time keeps moving — and this effect
    // also runs when the listener nudges their own slider.
    it("tracks the present on a reconcile no new payload caused", () => {
      setupMocks([channel()]);

      const { result } = renderHook(() =>
        useCampaignSoundscape("camp-1", { drive: true }),
      );
      act(() => result.current.enableSound());
      reconcile.mockClear();

      // Five minutes of a scene with nothing changing but the readout.
      act(() => void vi.advanceTimersByTime(300_000));

      // The tick moves a number on screen and nothing else. Reconciling twice
      // a second is what DRIFT_TOLERANCE_SECONDS exists to avoid; the only
      // reconciles in between are the slow drift checks.
      expect(reconcile.mock.calls.length).toBeLessThanOrEqual(
        300_000 / DRIFT_RECONCILE_MS,
      );

      act(() => result.current.setMaster(0.5));

      const now = reconcile.mock.calls.at(-1)?.[1] as number;
      // Five minutes on from the payload, not stuck at it.
      expect(now).toBeGreaterThan(SERVER_NOW + 299_000);
      expect(now).toBeLessThan(SERVER_NOW + 301_000);
    });

    // What that staleness actually cost: hasEndedAt is evaluated at whatever
    // instant reaches the mixer, and a one-shot that has plainly finished
    // reads as still running at a five-minute-old one. The mixer then treats
    // a paused, ended element as "PLAYING but not sounding" and calls play(),
    // which per the HTML spec seeks to zero first — the sound firing by
    // itself that the hasEndedAt guard was added to stop.
    it("hands the mixer an instant at which a finished one-shot is finished", () => {
      const oneShot = channel({
        loop: false,
        durationSeconds: 4,
        startedAt: new Date(SERVER_NOW).toISOString(),
      });
      setupMocks([oneShot]);

      const { result } = renderHook(() =>
        useCampaignSoundscape("camp-1", { drive: true }),
      );
      act(() => result.current.enableSound());
      reconcile.mockClear();

      act(() => void vi.advanceTimersByTime(300_000));
      act(() => result.current.setMaster(0.5));

      const now = reconcile.mock.calls.at(-1)?.[1] as number;
      const view = oneShot as unknown as SoundscapeChannelView;

      // The instant the payload carries, for contrast: the four-second sound
      // had not started yet, so nothing about it looks finished.
      expect(hasEndedAt(view, SERVER_NOW)).toBe(false);
      expect(hasEndedAt(view, now)).toBe(true);
    });

    // Both properties at once, which is the point: the machine clock is 90s
    // out AND five minutes have passed. Advancing a wrong clock and correcting
    // a frozen instant are each half a fix.
    it("stays on the server's clock as time passes, not on this machine's", () => {
      setupMocks([channel()]);

      const { result } = renderHook(() =>
        useCampaignSoundscape("camp-1", { drive: true }),
      );
      act(() => result.current.enableSound());
      reconcile.mockClear();

      act(() => void vi.advanceTimersByTime(300_000));
      act(() => result.current.setMaster(0.5));

      const now = reconcile.mock.calls.at(-1)?.[1] as number;
      // The local clock reached LOCAL_NOW + 300s, which is 90s short.
      expect(now - (LOCAL_NOW + 300_000)).toBe(SERVER_NOW - LOCAL_NOW);
    });
  });

  // A widget mounted late is first handed urql's cached mix, whose serverNow
  // is as old as the page. Anchoring on it put every playhead out by however
  // long the page had been open.
  describe("a cached reading", () => {
    it("is not used to correct the clock", () => {
      setupMocks([channel()], {
        stale: true,
        serverNow: LOCAL_NOW - 10 * 60_000,
      });

      const { result } = renderHook(() =>
        useCampaignSoundscape("camp-1", { drive: true }),
      );

      expect(result.current.serverNowMs).toBe(LOCAL_NOW);
    });

    it("still shows the cached mix while the network answer is on its way", () => {
      setupMocks([channel()], { stale: true });

      const { result } = renderHook(() =>
        useCampaignSoundscape("camp-1", { drive: true }),
      );

      expect(result.current.channels).toHaveLength(1);
    });
  });

  // Only one mount per campaign may own the audio elements; a second would
  // double every sound. See the `drive` option.
  describe("the drive option", () => {
    it("never builds a mixer for a read-only caller", () => {
      setupMocks([channel()]);

      const { result } = renderHook(() =>
        useCampaignSoundscape("camp-1", { drive: false }),
      );
      act(() => result.current.enableSound());

      expect(reconcile).not.toHaveBeenCalled();
      expect(unlock).not.toHaveBeenCalled();
    });

    it("defaults to read-only, so a new caller cannot become a second mixer", () => {
      setupMocks([channel()]);

      const { result } = renderHook(() => useCampaignSoundscape("camp-1"));
      act(() => result.current.enableSound());

      expect(reconcile).not.toHaveBeenCalled();
    });

    // SoundboardWidget (drive) and SoundboardWindow (read-only) are mounted
    // side by side, each with its own copy of the levels. Only the widget may
    // write them, or the window's stale copy reverts what the widget set.
    it("does not let a read-only caller overwrite or prune stored levels", () => {
      setupMocks([channel({ id: "channel-1" }), channel({ id: "channel-2" })]);
      window.localStorage.setItem(
        "campaignos:soundscape.levels",
        JSON.stringify({
          master: 1,
          trims: { "channel-1": 0.5, "channel-2": 0.25 },
        }),
      );

      const widget = renderHook(() =>
        useCampaignSoundscape("camp-1", { drive: true }),
      );
      const view = renderHook(() => useCampaignSoundscape("camp-1"));

      act(() => widget.result.current.setMaster(0.3));
      act(() => widget.result.current.setTrim("channel-1", 0.8));

      // channel-2 leaves the mix: both instances see it go.
      setupMocks([channel({ id: "channel-1" })]);
      widget.rerender();
      view.rerender();

      const stored = JSON.parse(
        window.localStorage.getItem("campaignos:soundscape.levels") ?? "{}",
      );
      expect(stored).toEqual({ master: 0.3, trims: { "channel-1": 0.8 } });
    });

    it("leaves stored levels untouched when only a read-only caller is mounted", () => {
      setupMocks([channel()]);
      window.localStorage.setItem(
        "campaignos:soundscape.levels",
        JSON.stringify({ master: 0.4, trims: { "channel-1": 0.5 } }),
      );

      const view = renderHook(() => useCampaignSoundscape("camp-1"));
      // The widget, unmounted here, is the one that writes; simulate it having
      // moved the master since this copy was read.
      window.localStorage.setItem(
        "campaignos:soundscape.levels",
        JSON.stringify({ master: 0.9, trims: { "channel-1": 0.5 } }),
      );
      // channel-1 leaves the mix while the read-only caller watches.
      setupMocks([]);
      view.rerender();

      expect(
        JSON.parse(
          window.localStorage.getItem("campaignos:soundscape.levels") ?? "{}",
        ),
      ).toEqual({ master: 0.9, trims: { "channel-1": 0.5 } });
    });
  });
  // urql keeps the last subscription payload across a reconnect, so the push
  // from before a drop is still there when the reconnect re-read answers.
  describe("choosing between the pushed and the queried mix", () => {
    function withPush(
      pushedChannels: ReturnType<typeof channel>[],
      at: number,
    ) {
      vi.mocked(useSubscription).mockImplementation((() => [
        {
          data: {
            soundscapeChanged: {
              campaignId: "camp-1",
              serverNow: new Date(at).toISOString(),
              maxChannels: 8,
              channels: pushedChannels,
            },
          },
          fetching: false,
          stale: false,
        },
        vi.fn(),
      ]) as never);
    }

    it("lets a newer re-read replace a push from before the drop", () => {
      setupMocks([]);
      withPush([channel()], SERVER_NOW - 60_000);

      const { result } = renderHook(() => useCampaignSoundscape("camp-1"));

      expect(result.current.channels).toHaveLength(0);
    });

    it("keeps a push that is newer than the query", () => {
      setupMocks([]);
      withPush([channel()], SERVER_NOW + 1_000);

      const { result } = renderHook(() => useCampaignSoundscape("camp-1"));

      expect(result.current.channels).toHaveLength(1);
    });
  });
});

describe("withTrim", () => {
  // One localStorage key holds every campaign's trims, keyed by channel id,
  // and nothing ever removed one — so it grew by a key per channel heard.
  it("forgets a trim set back to the default", () => {
    const levels = withTrim({ master: 1, trims: { a: 0.5 } }, "a", 1);

    expect(levels.trims).toEqual({});
  });

  it("evicts the least recently set trim past the cap", () => {
    let levels = { master: 1, trims: {} as Record<string, number> };
    for (let i = 0; i <= MAX_STORED_TRIMS; i += 1) {
      levels = withTrim(levels, `channel-${i}`, 0.5);
    }
    // Re-setting the oldest survivor moves it to the back of the queue.
    levels = withTrim(levels, "channel-1", 0.25);
    levels = withTrim(levels, "channel-extra", 0.5);

    expect(Object.keys(levels.trims)).toHaveLength(MAX_STORED_TRIMS);
    expect(levels.trims).not.toHaveProperty("channel-0");
    expect(levels.trims).not.toHaveProperty("channel-2");
    expect(levels.trims["channel-1"]).toBe(0.25);
  });
});
