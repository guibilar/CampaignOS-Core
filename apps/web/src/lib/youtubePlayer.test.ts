import { createRef } from "react";
import { act, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { useYouTubePlayer } from "./youtubePlayer";

/**
 * The IFrame API, stubbed at the one seam that matters: `window.YT.Player`.
 *
 * `loadYouTubeIframeApi` short-circuits to a resolved promise when that exists,
 * so nothing here injects a script tag or waits on a network the test
 * environment has no way to serve. The player instance is a spy bag, and the
 * event callbacks the real API would fire are captured so a test can fire them
 * itself — which is the only way to exercise a boot sequence and a state
 * change without a live iframe.
 */
const player = {
  loadVideoById: vi.fn(),
  cueVideoById: vi.fn(),
  playVideo: vi.fn(),
  pauseVideo: vi.fn(),
  seekTo: vi.fn(),
  getCurrentTime: vi.fn(() => 0),
  // Unknown until metadata arrives, which is what the API reports as 0.
  getDuration: vi.fn(() => 0),
  // Unstarted: the state a player sits in when its play request was refused.
  getPlayerState: vi.fn(() => -1),
  setVolume: vi.fn(),
  destroy: vi.fn(),
};

let events: {
  onReady?: () => void;
  onStateChange?: (event: { data: number }) => void;
} = {};
const construct = vi.fn();

function containerRef() {
  const ref = createRef<HTMLDivElement>();

  // Stands in for the div SoundboardWidget keeps mounted for the player's
  // whole lifetime — the hook only constructs a player when it has one.
  ref.current = document.createElement("div");

  return ref;
}

/**
 * Mounts the hook and lets the API promise settle, since the player is only
 * constructed in that promise's continuation.
 */
async function mount(options: Parameters<typeof useYouTubePlayer>[1] = {}) {
  const ref = containerRef();
  const view = renderHook(() => useYouTubePlayer(ref, options));

  await act(async () => {});

  return view;
}

beforeEach(() => {
  vi.clearAllMocks();
  player.getDuration.mockReturnValue(0);
  player.getCurrentTime.mockReturnValue(0);
  events = {};
  vi.useFakeTimers();

  window.YT = {
    // A function declaration, not an arrow: the hook calls this with `new`,
    // and an arrow function is not a constructor. Returning an object from a
    // constructor call is what hands back the shared spy bag above.
    Player: vi.fn(function Player(
      element: HTMLElement,
      options: { events?: typeof events },
    ) {
      construct(element);
      events = options.events ?? {};
      return player;
    }) as unknown as NonNullable<typeof window.YT>["Player"],
  } as NonNullable<typeof window.YT>;
});

afterEach(() => {
  vi.useRealTimers();
  delete window.YT;
});

describe("useYouTubePlayer", () => {
  describe("enabled", () => {
    // The gate a listener's opt-in rides on. Constructing the player is what
    // reaches youtube.com, so "not joined" has to mean "not constructed"
    // rather than "constructed and paused".
    it("builds no player while disabled", async () => {
      await mount({ enabled: false });

      expect(construct).not.toHaveBeenCalled();
    });

    it("builds one when enabled", async () => {
      await mount({ enabled: true });

      expect(construct).toHaveBeenCalledTimes(1);
    });

    it("builds one when it is turned on later", async () => {
      const ref = containerRef();
      const { rerender } = renderHook(
        ({ enabled }) => useYouTubePlayer(ref, { enabled }),
        { initialProps: { enabled: false } },
      );

      await act(async () => {});
      expect(construct).not.toHaveBeenCalled();

      rerender({ enabled: true });
      await act(async () => {});

      expect(construct).toHaveBeenCalledTimes(1);
    });
  });

  describe("boot queue", () => {
    // loadVideoById autoplays. A channel paused at the table used to start
    // for the one listener whose player had just booted, because the pause
    // that followed the load found no player to pause and was dropped.
    it("cues, not loads, a queued video nobody asked to play", async () => {
      const { result } = await mount({ enabled: true });

      act(() => {
        result.current.loadVideo("dQw4w9WgXcQ", 30);
        result.current.pause();
      });
      act(() => events.onReady?.());

      expect(player.cueVideoById).toHaveBeenCalledWith("dQw4w9WgXcQ", 30);
      expect(player.loadVideoById).not.toHaveBeenCalled();
      expect(player.playVideo).not.toHaveBeenCalled();
    });

    it("loads a queued video that was asked to play", async () => {
      const { result } = await mount({ enabled: true });

      act(() => {
        result.current.loadVideo("dQw4w9WgXcQ", 30);
        result.current.play();
      });
      act(() => events.onReady?.());

      expect(player.loadVideoById).toHaveBeenCalledWith("dQw4w9WgXcQ", 30);
      expect(player.cueVideoById).not.toHaveBeenCalled();
    });

    // A play() arriving before the player boots used to be dropped, which is
    // precisely the call made from a listener's join gesture — that gesture is
    // frequently what constructs the player in the first place.
    it("flushes a queued play, after the load it was queued with", async () => {
      const { result } = await mount({ enabled: true });

      act(() => {
        result.current.loadVideo("dQw4w9WgXcQ", 30);
        result.current.play();
      });
      expect(player.playVideo).not.toHaveBeenCalled();

      act(() => events.onReady?.());

      expect(player.playVideo).toHaveBeenCalled();
      expect(player.loadVideoById.mock.invocationCallOrder[0]).toBeLessThan(
        player.playVideo.mock.invocationCallOrder[0],
      );
    });
    // The widget sets volume once per change, normally before the listener
    // joins and the player boots, so a call dropped here was never repeated.
    it("applies a volume set before the player existed", async () => {
      const ref = containerRef();
      const { result, rerender } = renderHook(
        ({ enabled }) => useYouTubePlayer(ref, { enabled }),
        { initialProps: { enabled: false } },
      );

      act(() => result.current.setVolume(0.25));
      rerender({ enabled: true });
      await act(async () => {});
      act(() => events.onReady?.());

      expect(player.setVolume).toHaveBeenCalledWith(25);
    });
  });

  describe("loop and position", () => {
    const ENDED = 0;
    const PLAYING = 1;

    // The server leaves the end of a YouTube video to the player, and the
    // player did nothing there: a looping bed simply stopped.
    it("restarts a looping video when it ends", async () => {
      const { result } = await mount({
        enabled: true,
        loop: true,
        getTargetPosition: () => 610,
      });
      act(() => events.onReady?.());
      act(() => result.current.play());
      player.playVideo.mockClear();
      player.getDuration.mockReturnValue(300);

      act(() => events.onStateChange?.({ data: ENDED }));

      // 610s into a 300s loop is 10s into its third pass.
      expect(player.seekTo).toHaveBeenCalledWith(10, true);
      expect(player.playVideo).toHaveBeenCalled();
    });

    it("leaves a non-looping video ended", async () => {
      const { result } = await mount({ enabled: true, loop: false });
      act(() => events.onReady?.());
      act(() => result.current.play());
      player.playVideo.mockClear();

      act(() => events.onStateChange?.({ data: ENDED }));

      expect(player.playVideo).not.toHaveBeenCalled();
    });

    // The server's position is unbounded for YouTube, since it never learns
    // the length. An hour into a five-minute loop, a late joiner was loaded at
    // 3600s — past the end, so they heard nothing.
    it("folds a past-the-end start position into the video once its length is known", async () => {
      const { result } = await mount({
        enabled: true,
        loop: true,
        getTargetPosition: () => 3605,
      });
      act(() => {
        result.current.loadVideo("dQw4w9WgXcQ", 3605);
        result.current.play();
      });
      act(() => events.onReady?.());
      player.getDuration.mockReturnValue(300);
      player.getCurrentTime.mockReturnValue(300);

      act(() => events.onStateChange?.({ data: PLAYING }));

      expect(player.seekTo).toHaveBeenCalledWith(5, true);
    });

    it("wraps a seek by the known length", async () => {
      const { result } = await mount({ enabled: true, loop: true });
      act(() => events.onReady?.());
      player.getDuration.mockReturnValue(300);

      act(() => result.current.seekTo(650));

      expect(player.seekTo).toHaveBeenCalledWith(50, true);
    });
  });

  describe("blocked playback", () => {
    // playVideo() returns nothing at all — unlike HTMLMediaElement.play(),
    // which rejects — so a refused autoplay can only be told from a slow one
    // by waiting and asking what state the player settled into.
    it("reports a play that never took", async () => {
      const onBlocked = vi.fn();
      const { result } = await mount({ enabled: true, onBlocked });

      act(() => events.onReady?.());
      act(() => result.current.play());
      expect(onBlocked).not.toHaveBeenCalled();

      act(() => void vi.advanceTimersByTime(2000));

      expect(onBlocked).toHaveBeenCalledTimes(1);
    });

    it("stays quiet once the video is going", async () => {
      const onBlocked = vi.fn();
      const { result } = await mount({ enabled: true, onBlocked });

      act(() => events.onReady?.());
      act(() => result.current.play());
      // 1 is PLAYING. The real API fires this the moment playback starts.
      act(() => events.onStateChange?.({ data: 1 }));
      act(() => void vi.advanceTimersByTime(2000));

      expect(onBlocked).not.toHaveBeenCalled();
    });

    it("stays quiet while the video is still buffering", async () => {
      const onBlocked = vi.fn();
      const { result } = await mount({ enabled: true, onBlocked });

      act(() => events.onReady?.());
      act(() => result.current.play());
      // 3 is BUFFERING — the request took, the bytes are just not here yet.
      act(() => events.onStateChange?.({ data: 3 }));
      act(() => void vi.advanceTimersByTime(2000));

      expect(onBlocked).not.toHaveBeenCalled();
    });

    // A deliberate pause is not a refusal. Without this, pausing a channel
    // within the settle window would raise an "enable sound" prompt at the
    // listener who had just been told the table stopped.
    it("does not report a play the caller itself cancelled", async () => {
      const onBlocked = vi.fn();
      const { result } = await mount({ enabled: true, onBlocked });

      act(() => events.onReady?.());
      act(() => result.current.play());
      act(() => result.current.pause());
      act(() => void vi.advanceTimersByTime(2000));

      expect(onBlocked).not.toHaveBeenCalled();
    });

    // Re-armed rather than stacked, so a listener pressing the prompt twice
    // gets one verdict rather than one per press.
    it("gives one verdict per settle window however many presses", async () => {
      const onBlocked = vi.fn();
      const { result } = await mount({ enabled: true, onBlocked });

      act(() => events.onReady?.());
      act(() => {
        result.current.play();
        result.current.play();
        result.current.play();
      });
      act(() => void vi.advanceTimersByTime(2000));

      expect(onBlocked).toHaveBeenCalledTimes(1);
    });
  });

  it("scales 0..1 to the API's 0..100", async () => {
    const { result } = await mount({ enabled: true });

    act(() => events.onReady?.());
    act(() => result.current.setVolume(0.5));

    expect(player.setVolume).toHaveBeenCalledWith(50);
  });

  // The API replaces the element it is handed with its iframe. Handing it the
  // host React owns swapped that node out from under React, and after a
  // destroy the next player was built on the detached original.
  it("builds each player on its own element inside the host", async () => {
    const ref = containerRef();
    const { rerender } = renderHook(
      ({ enabled }) => useYouTubePlayer(ref, { enabled }),
      { initialProps: { enabled: true } },
    );
    await act(async () => {});

    const first = construct.mock.calls[0][0] as HTMLElement;
    expect(first).not.toBe(ref.current);
    expect(first.parentElement).toBe(ref.current);

    rerender({ enabled: false });
    expect(ref.current!.childElementCount).toBe(0);

    rerender({ enabled: true });
    await act(async () => {});
    const second = construct.mock.calls[1][0] as HTMLElement;
    expect(second.parentElement).toBe(ref.current);
  });

  it("reports a play as blocked when the API script fails, and retries on the next play", async () => {
    delete window.YT;
    const onBlocked = vi.fn();
    const ref = containerRef();
    const { result } = renderHook(() =>
      useYouTubePlayer(ref, { enabled: true, onBlocked }),
    );
    act(() => result.current.play());

    const script = document.head.querySelector<HTMLScriptElement>(
      'script[src="https://www.youtube.com/iframe_api"]',
    );
    expect(script).not.toBeNull();
    await act(async () => {
      script!.dispatchEvent(new Event("error"));
    });

    expect(onBlocked).toHaveBeenCalled();
    expect(
      document.head.querySelector(
        'script[src="https://www.youtube.com/iframe_api"]',
      ),
    ).toBeNull();

    act(() => result.current.play());
    expect(
      document.head.querySelector(
        'script[src="https://www.youtube.com/iframe_api"]',
      ),
    ).not.toBeNull();
  });
});
