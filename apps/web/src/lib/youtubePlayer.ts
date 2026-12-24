import { useEffect, useRef, useState } from "react";
import type { RefObject } from "react";

// Minimal shape of the bits of the YouTube IFrame Player API this app
// actually uses — the full official surface is far larger.
interface YTPlayerInstance {
  loadVideoById: (videoId: string, startSeconds?: number) => void;
  cueVideoById: (videoId: string, startSeconds?: number) => void;
  playVideo: () => void;
  pauseVideo: () => void;
  seekTo: (seconds: number, allowSeekAhead?: boolean) => void;
  getCurrentTime: () => number;
  getDuration: () => number;
  getPlayerState: () => number;
  setVolume: (volume: number) => void;
  destroy: () => void;
}

interface YTNamespace {
  Player: new (
    element: HTMLElement,
    options: {
      height?: string | number;
      width?: string | number;
      events?: {
        onReady?: () => void;
        onStateChange?: (event: { data: number }) => void;
      };
    },
  ) => YTPlayerInstance;
}

/**
 * The player states this module reasons about, from the IFrame API.
 *
 * Only the two that mean "the video is going" are named, because the only
 * question asked of them is whether a play request took — see the settle
 * check in `armBlockedCheck`.
 */
const PLAYER_STATE_ENDED = 0;
const PLAYER_STATE_PLAYING = 1;
const PLAYER_STATE_BUFFERING = 3;
const PLAYER_STATE_CUED = 5;

/**
 * How long a `playVideo()` gets to take effect before it is called blocked.
 *
 * `playVideo()` returns nothing — unlike `HTMLMediaElement.play()`, which
 * rejects — so a refused autoplay is indistinguishable from a slow one except
 * by waiting. A second is long enough that a player merely fetching its first
 * bytes has reached BUFFERING, and short enough that a listener staring at a
 * silent tab is told what to do about it.
 */
const BLOCKED_SETTLE_MS = 1000;

declare global {
  interface Window {
    YT?: YTNamespace;
    onYouTubeIframeAPIReady?: () => void;
  }
}

const IFRAME_API_URL = "https://www.youtube.com/iframe_api";

// Module-scope singleton — the IFrame API script only needs loading once
// per page, same lazy-init-guarded-by-window pattern as
// diceRollSound.ts's audio element cache.
let apiLoadPromise: Promise<YTNamespace> | null = null;

function loadYouTubeIframeApi(): Promise<YTNamespace> {
  if (typeof window === "undefined") {
    // Never resolves outside a browser (SSR/tests that don't mock window.YT
    // won't await this) — callers only invoke it from a mount effect.
    return new Promise(() => {});
  }
  if (window.YT?.Player) {
    return Promise.resolve(window.YT);
  }
  if (apiLoadPromise) {
    return apiLoadPromise;
  }

  apiLoadPromise = new Promise((resolve, reject) => {
    const previousReady = window.onYouTubeIframeAPIReady;
    window.onYouTubeIframeAPIReady = () => {
      previousReady?.();
      resolve(window.YT as YTNamespace);
    };
    // Hardcoded constant, not user input — no injection risk from this src.
    const script = document.createElement("script");
    script.src = IFRAME_API_URL;
    // Blocked (an ad-blocker, a network hiccup): reject, and forget this
    // attempt so the next one loads afresh. Left pending, the promise never
    // settled and YouTube stayed silent until a page reload.
    script.onerror = () => {
      script.remove();
      window.onYouTubeIframeAPIReady = previousReady;
      apiLoadPromise = null;
      reject(new Error("The YouTube player could not be loaded."));
    };
    document.head.appendChild(script);
  });
  return apiLoadPromise;
}

export interface YouTubePlayerHandle {
  loadVideo: (videoId: string, startSeconds?: number) => void;
  play: () => void;
  pause: () => void;
  getCurrentTime: () => number;
  getPlayerState: () => number;
  /**
   * Moves the playhead of the already-loaded video.
   *
   * Distinct from loadVideo's startSeconds, which only applies to a video
   * being loaded: re-anchoring a video that is already playing is what keeps
   * a YouTube channel in step after the Storyteller seeks or replays it.
   */
  seekTo: (seconds: number) => void;
  /**
   * 0..1, scaled to the YouTube API's 0..100. The soundscape's mix level and
   * each listener's own trim multiply into this, exactly as they multiply
   * into an upload channel's element.volume.
   */
  setVolume: (volume: number) => void;
}

export interface UseYouTubePlayerOptions {
  /**
   * Whether this listener has asked to hear anything yet.
   *
   * False keeps the player from being constructed at all — the IFrame API
   * script is not fetched and no request reaches youtube.com. A soundscape
   * starts silent on purpose (see `joined` in useCampaignSoundscape), and a
   * player who never opts in should no more contact YouTube than they should
   * hear it.
   *
   * Only ever goes false -> true within one page life, so there is no
   * un-joining to tear down; the unmount cleanup is unchanged.
   */
  enabled?: boolean;
  /**
   * Called when a play request did not take, which in practice means the
   * browser's autoplay policy refused it. The counterpart to AudioMixer's
   * option of the same name, and it feeds the same "enable sound" prompt.
   */
  onBlocked?: () => void;
  /**
   * Whether the video should start over when it ends.
   *
   * The server leaves the end of a YouTube video to the player — it never
   * learns the video's length — so a looping channel only loops because this
   * hook restarts it on ENDED.
   */
  loop?: boolean;
  /**
   * Where the table's playhead is right now, unwrapped (seconds since the
   * video's start as if it ran forever).
   *
   * Only this hook ever learns the video's real length, so it is the half that
   * folds the server's unbounded position back into the video: modulo the
   * length when looping, clamped to it when not. Asked on every restart rather
   * than captured once, so a loop lands where the rest of the table is.
   */
  getTargetPosition?: () => number;
}

/**
 * Folds an unbounded playhead into a video of known length.
 *
 * A duration of 0 means "not known yet" — the IFrame API reports that until
 * metadata arrives — and leaves the position alone.
 */
export function wrapYouTubePosition(
  seconds: number,
  durationSeconds: number,
  loop: boolean,
): number {
  const position = Math.max(0, Number.isFinite(seconds) ? seconds : 0);

  if (!(durationSeconds > 0)) {
    return position;
  }

  return loop
    ? position % durationSeconds
    : Math.min(position, durationSeconds);
}

// Creates a YT.Player instance once for the given container (ref-stored,
// never recreated on re-render) and exposes a small imperative handle over
// it. loadVideo and play calls arriving before the player fires onReady are
// queued and flushed once it does, so callers don't need to know the
// player's async boot state.
export function useYouTubePlayer(
  containerRef: RefObject<HTMLDivElement | null>,
  options: UseYouTubePlayerOptions = {},
): YouTubePlayerHandle {
  const enabled = options.enabled ?? true;
  const playerRef = useRef<YTPlayerInstance | null>(null);
  const readyRef = useRef(false);
  const pendingRef = useRef<{ videoId: string; startSeconds: number } | null>(
    null,
  );
  // A play() that arrived before the player booted. Kept separate from
  // pendingRef's startSeconds because loading and starting are different
  // requests: a channel can be loaded at a position and left paused.
  const pendingPlayRef = useRef(false);
  // Whether the table wants this video playing, as last told by play() or
  // pause(). This, not the call that loaded it, decides whether a video starts:
  // loadVideoById autoplays, so a load is only allowed to be one while the
  // channel is meant to be heard. Everything else cues.
  const wantsPlayRef = useRef(false);
  // A load whose start position was asked for before the video's length was
  // known. The first CUED/PLAYING state after it is when the length becomes
  // readable, and the moment to fold a past-the-end position back in.
  const needsWrapCheckRef = useRef(false);
  // The last requested volume, 0-100. Held for the same reason: the caller
  // sets volume once per change, and a change made before the player booted
  // (the usual case — the player only boots when the listener joins) would
  // otherwise leave it at YouTube's default until the next change.
  const volumeRef = useRef<number | null>(null);
  const blockedTimerRef = useRef<number | null>(null);
  // Bumped to retry a load that failed: the next play() — normally the
  // listener answering the "enable sound" prompt the failure raised — tries
  // the API script again rather than staying silent until a reload.
  const loadFailedRef = useRef(false);
  const [loadAttempt, setLoadAttempt] = useState(0);

  // Held in a ref so the imperative handle below can call the latest one
  // without being rebuilt, and without the mount effect depending on a
  // callback the caller re-creates every render. Written from an effect
  // rather than during render — refs are not render-time state — which is
  // ample: the verdict it feeds is a second away at the earliest.
  const onBlockedRef = useRef(options.onBlocked);
  const loopRef = useRef(options.loop ?? false);
  const targetPositionRef = useRef(options.getTargetPosition);

  useEffect(() => {
    onBlockedRef.current = options.onBlocked;
    loopRef.current = options.loop ?? false;
    targetPositionRef.current = options.getTargetPosition;
  }, [options.onBlocked, options.loop, options.getTargetPosition]);

  const wrapped = (seconds: number) =>
    wrapYouTubePosition(
      seconds,
      playerRef.current?.getDuration() ?? 0,
      loopRef.current,
    );

  const startVideo = (videoId: string, startSeconds: number) => {
    needsWrapCheckRef.current = true;
    if (wantsPlayRef.current) {
      playerRef.current?.loadVideoById(videoId, startSeconds);
    } else {
      playerRef.current?.cueVideoById(videoId, startSeconds);
    }
  };

  const clearBlockedCheck = () => {
    if (blockedTimerRef.current !== null) {
      window.clearTimeout(blockedTimerRef.current);
      blockedTimerRef.current = null;
    }
  };

  /**
   * Watches a play request for long enough to tell "refused" from "starting".
   *
   * Re-armed rather than stacked: a second press while one check is pending
   * replaces it, so a listener pressing twice gets one verdict rather than
   * two.
   */
  const armBlockedCheck = () => {
    clearBlockedCheck();
    blockedTimerRef.current = window.setTimeout(() => {
      blockedTimerRef.current = null;

      const state = playerRef.current?.getPlayerState();

      if (state !== PLAYER_STATE_PLAYING && state !== PLAYER_STATE_BUFFERING) {
        onBlockedRef.current?.();
      }
    }, BLOCKED_SETTLE_MS);
  };

  useEffect(() => {
    if (!enabled) {
      return;
    }

    let cancelled = false;

    const host = containerRef.current;

    loadYouTubeIframeApi().then(
      (YTApi) => {
        if (cancelled || !host || playerRef.current) {
          return;
        }
        // A fresh element per player, inside the host. The IFrame API replaces
        // the element it is handed with its iframe — handed the host itself,
        // it swapped out the node React owns (and its off-screen class), and
        // after a destroy the next player was built on that detached div.
        const mount = document.createElement("div");
        host.appendChild(mount);
        playerRef.current = new YTApi.Player(mount, {
          height: "100%",
          width: "100%",
          events: {
            onReady: () => {
              readyRef.current = true;
              if (volumeRef.current !== null) {
                playerRef.current?.setVolume(volumeRef.current);
              }
              if (pendingRef.current) {
                // Cued unless a play is queued with it: loadVideoById starts
                // the video, and a channel that is paused at the table must
                // not start for the one listener whose player just booted.
                startVideo(
                  pendingRef.current.videoId,
                  pendingRef.current.startSeconds,
                );
                pendingRef.current = null;
              }
              // After the load, so a queued play starts the video that was
              // queued with it rather than whatever was cued before.
              if (pendingPlayRef.current) {
                pendingPlayRef.current = false;
                playerRef.current?.playVideo();
                armBlockedCheck();
              }
            },
            onStateChange: (event) => {
              // The video is going, so whatever play request is outstanding
              // took. Nothing to report and nothing left to check.
              if (
                event.data === PLAYER_STATE_PLAYING ||
                event.data === PLAYER_STATE_BUFFERING
              ) {
                clearBlockedCheck();
              }

              const instance = playerRef.current;
              if (!instance) {
                return;
              }

              // The length is readable from here on. A start position asked
              // for before it was known may lie past the end — a listener
              // joining an hour into a five-minute looping bed — so fold it in
              // now, once.
              if (
                needsWrapCheckRef.current &&
                (event.data === PLAYER_STATE_PLAYING ||
                  event.data === PLAYER_STATE_CUED)
              ) {
                const duration = instance.getDuration();
                if (duration > 0) {
                  needsWrapCheckRef.current = false;
                  const current = instance.getCurrentTime();
                  const target = wrapped(
                    targetPositionRef.current?.() ?? current,
                  );
                  if (Math.abs(target - current) > 1) {
                    instance.seekTo(target, true);
                  }
                }
              }

              if (
                event.data === PLAYER_STATE_ENDED &&
                loopRef.current &&
                wantsPlayRef.current
              ) {
                instance.seekTo(
                  wrapped(targetPositionRef.current?.() ?? 0),
                  true,
                );
                instance.playVideo();
              }
            },
          },
        });
      },
      () => {
        // The API script failed to load. Nothing to drive; a play request made
        // in the meantime is answered as blocked, so the listener is told
        // something rather than left with a silent channel.
        if (cancelled) {
          return;
        }
        loadFailedRef.current = true;
        if (pendingPlayRef.current || wantsPlayRef.current) {
          onBlockedRef.current?.();
        }
      },
    );

    return () => {
      cancelled = true;
      clearBlockedCheck();
      playerRef.current?.destroy();
      playerRef.current = null;
      // Whatever the API left behind (its iframe, or our mount if it never
      // got that far) — the host's children are this hook's, never React's.
      host?.replaceChildren();
      readyRef.current = false;
      pendingPlayRef.current = false;
      needsWrapCheckRef.current = false;
    };
    // Runs at most twice: once inert while the listener has not joined, and
    // once for real when they do. The container div stays mounted for the
    // widget's whole lifetime (see SoundboardWidget) specifically so nothing
    // else can re-run it — a YT.Player is expensive to recreate and doing so
    // on a collapse/expand toggle would tear down the audio.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [enabled, loadAttempt]);

  return {
    loadVideo: (videoId, startSeconds = 0) => {
      if (readyRef.current && playerRef.current) {
        startVideo(videoId, startSeconds);
      } else {
        pendingRef.current = { videoId, startSeconds };
      }
    },
    play: () => {
      wantsPlayRef.current = true;
      // Queued rather than dropped when the player is still booting. The
      // call that matters most is the one made from the listener's own
      // "join" gesture, and that gesture is frequently what constructs the
      // player in the first place — see the `enabled` option.
      if (!readyRef.current || !playerRef.current) {
        pendingPlayRef.current = true;
        if (loadFailedRef.current) {
          loadFailedRef.current = false;
          setLoadAttempt((attempt) => attempt + 1);
        }
        return;
      }

      playerRef.current.playVideo();
      armBlockedCheck();
    },
    pause: () => {
      // A deliberate pause is not a refused play; drop any outstanding
      // verdict rather than reporting the pause as a block.
      wantsPlayRef.current = false;
      pendingPlayRef.current = false;
      clearBlockedCheck();
      playerRef.current?.pauseVideo();
    },
    // Only meaningful once the player is ready; before that the pending
    // loadVideo above already carries its own start position, so there is
    // nothing to queue here.
    seekTo: (seconds: number) => {
      if (readyRef.current) {
        playerRef.current?.seekTo(wrapped(seconds), true);
      } else if (pendingRef.current) {
        pendingRef.current.startSeconds = Math.max(0, seconds);
      }
    },
    getCurrentTime: () => playerRef.current?.getCurrentTime() ?? 0,
    getPlayerState: () => playerRef.current?.getPlayerState() ?? -1,
    setVolume: (volume: number) => {
      volumeRef.current = Math.round(clamp01(volume) * 100);
      if (readyRef.current) {
        playerRef.current?.setVolume(volumeRef.current);
      }
    },
  };
}

function clamp01(value: number): number {
  if (!Number.isFinite(value)) {
    return 0;
  }

  return Math.min(1, Math.max(0, value));
}
