import { resolveUploadUrl } from "./apiOrigin";
import {
  DRIFT_TOLERANCE_SECONDS,
  effectiveVolume,
  hasEndedAt,
  positionSecondsAt,
} from "./soundscape";
import type { SoundscapeChannelView } from "./soundscape";

/**
 * The slice of HTMLAudioElement this engine actually uses.
 *
 * Declared rather than depending on the DOM type so the reconcile logic —
 * where every real bug in this file will live — is unit-testable against a
 * plain object, with no jsdom media stubbing.
 */
export interface MixerElement {
  src: string;
  loop: boolean;
  volume: number;
  // iOS ignores `volume` (it always reads 1), but honours `muted` — so a
  // level of zero, the master mute included, is enforced through this too.
  muted: boolean;
  currentTime: number;
  readonly paused: boolean;
  // Whether the element itself has played to its end. Not the same question
  // as the server-derived hasEndedAt: the element may run a little ahead of
  // the server's playhead (inside DRIFT_TOLERANCE_SECONDS), or the file may
  // be shorter than the duration the server stored.
  readonly ended: boolean;
  // Typed as possibly-void because that is what older browsers and jsdom
  // actually return; the mixer normalizes it rather than assuming a Promise.
  play(): Promise<void> | void;
  pause(): void;
  // The pair that actually releases a media element. See dispose().
  removeAttribute(name: string): void;
  load(): void;
  /**
   * Present when the element is routed through a Web Audio gain stage, which
   * is the only volume control iOS honours. The mixer then sets the level
   * here and leaves `volume` at full.
   */
  setGain?: (gain: number) => void;
}

/** The rejection a browser's autoplay policy gives play(). */
export function isAutoplayRefusal(error: unknown): boolean {
  return (
    typeof error === "object" &&
    error !== null &&
    (error as { name?: unknown }).name === "NotAllowedError"
  );
}

export interface AudioMixerOptions {
  /** Injected so tests need no jsdom, and so YouTube channels can opt out. */
  createElement: (src: string) => MixerElement;
  /** Called when the browser refuses playback until a user gesture. */
  onBlocked?: () => void;
}

export interface MixerLevels {
  master: number;
  /** Per-channel trim, keyed by channel id. Missing means 1. */
  trims: Record<string, number>;
}

/**
 * Drives one HTMLAudioElement per playing channel, reconciling them against
 * the mix the server reports.
 *
 * Deliberately not a React component and not a hook: the elements have to
 * outlive any particular render, and the interesting logic is a diff between
 * "what is sounding" and "what should be sounding" — which is much easier to
 * get right, and to test, as a plain object.
 */
export class AudioMixer {
  private readonly elements = new Map<string, MixerElement>();
  private blocked = false;
  // A plain field rather than a constructor parameter property: apps/web
  // compiles with erasableSyntaxOnly, which forbids that syntax.
  private readonly options: AudioMixerOptions;

  constructor(options: AudioMixerOptions) {
    this.options = options;
  }

  /** Channel ids currently holding an element. Exposed for tests. */
  get activeIds(): string[] {
    return [...this.elements.keys()];
  }

  /** True once the browser has refused playback for want of a gesture. */
  get isBlocked(): boolean {
    return this.blocked;
  }

  /**
   * Brings every element in line with `channels` as of `serverNowMs`.
   *
   * Safe to call as often as you like: it is a pure function of the arguments
   * plus what is already sounding, so a duplicate or out-of-order event
   * converges rather than compounding. That is what lets the subscription
   * send whole-mix snapshots and the client apply them blindly.
   */
  reconcile(
    channels: SoundscapeChannelView[],
    serverNowMs: number,
    levels: MixerLevels,
  ): void {
    const seen = new Set<string>();

    for (const channel of channels) {
      seen.add(channel.id);
      this.applyChannel(channel, serverNowMs, levels);
    }

    // Anything the server no longer lists is gone from the mix — removed, or
    // the whole thing cleared.
    for (const id of [...this.elements.keys()]) {
      if (!seen.has(id)) {
        this.dispose(id);
      }
    }
  }

  /**
   * Retries every paused-but-should-be-playing element after a user gesture.
   *
   * Browsers block audio until the page has been interacted with, so a player
   * who loads mid-scene hears nothing at all until this is called. That is
   * the whole reason the widget shows an explicit "enable sound" control.
   */
  async unlock(
    channels: SoundscapeChannelView[],
    serverNowMs: number,
    levels: MixerLevels,
  ): Promise<void> {
    this.blocked = false;
    this.reconcile(channels, serverNowMs, levels);
  }

  /** Tears every element down. For unmount. */
  disposeAll(): void {
    for (const id of [...this.elements.keys()]) {
      this.dispose(id);
    }
  }

  private applyChannel(
    channel: SoundscapeChannelView,
    serverNowMs: number,
    levels: MixerLevels,
  ): void {
    // A YouTube channel is driven by the iframe player, not by an audio
    // element; the widget owns that half. A channel with no url has nothing
    // to point an element at.
    if (channel.source !== "UPLOAD" || !channel.trackUrl) {
      return;
    }

    const element = this.elements.get(channel.id) ?? this.adopt(channel);

    element.loop = channel.loop;
    const volume = effectiveVolume(
      channel.mixVolume,
      levels.trims[channel.id] ?? 1,
      levels.master,
    );
    if (element.setGain) {
      element.volume = 1;
      element.setGain(volume);
    } else {
      element.volume = volume;
    }
    element.muted = volume <= 0;

    if (channel.state !== "PLAYING") {
      if (!element.paused) {
        element.pause();
      }

      // A paused channel still shows a playhead, so keep the element where
      // the server says it is rather than wherever it stopped.
      this.seekIfDrifted(element, channel.offsetSeconds);
      return;
    }

    // A non-looping channel that has run past its duration is finished, even
    // though the server still calls it PLAYING — there is no ENDED state to
    // transition to (see hasEndedAt). Leave it where it stopped.
    //
    // Without this the branch below is a replay engine: a finished element is
    // `paused`, and play() on an ended element seeks to the start first, so
    // every reconcile restarts every one-shot the table has fired. Reconcile
    // runs on any Storyteller mutation, any cache refetch, and on this
    // listener merely moving their own volume slider — which is what made
    // sounds appear to fire by themselves, fire in duplicate, and fire again
    // on rejoining the campaign.
    if (hasEndedAt(channel, serverNowMs)) {
      if (!element.paused) {
        element.pause();
      }

      return;
    }

    this.seekIfDrifted(
      element,
      positionSecondsAt(channel, serverNowMs),
      channel.loop ? channel.durationSeconds : null,
    );

    // The element can have reached its own end before the server's derived
    // one does — it may be running up to DRIFT_TOLERANCE_SECONDS ahead, or
    // the file is shorter than the stored duration. play() on an ended element
    // seeks to the start (HTML spec), so calling it here would restart the
    // one-shot for this listener. Checked after the drift correction, since a
    // genuine seek back into the track clears `ended` and should play.
    if (!channel.loop && element.ended) {
      return;
    }

    if (element.paused) {
      // Wrapped rather than chained directly: HTMLMediaElement.play() returns
      // undefined rather than a Promise in older browsers and in jsdom, so
      // `element.play().catch(...)` throws on the very environments least able
      // to report it. Promise.resolve normalizes both.
      void Promise.resolve(element.play()).catch((error: unknown) => {
        // Only the autoplay policy asks for a gesture. Anything else — an
        // AbortError from a pause that landed while play() was pending, a
        // track that won't decode — is not fixed by pressing "enable sound",
        // and showing that button for it offered a control that did nothing.
        if (!isAutoplayRefusal(error)) {
          return;
        }
        this.blocked = true;
        this.options.onBlocked?.();
      });
    }
  }

  private adopt(channel: SoundscapeChannelView): MixerElement {
    // resolveUploadUrl prefixes the API origin in dev, where the SPA and the
    // API sit on different ports, and refuses anything not root-relative.
    const element = this.options.createElement(
      resolveUploadUrl(channel.trackUrl ?? ""),
    );

    this.elements.set(channel.id, element);

    return element;
  }

  /**
   * Assigns currentTime only when it is meaningfully wrong.
   *
   * Assigning it at all interrupts decoding, so doing it on every event — of
   * which there is one per DM action, plus every tick if this were driven by
   * the clock — turns steady ambience into a stutter. The tolerance is what
   * makes this a correction rather than a metronome.
   *
   * `loopPeriod` makes the distance wrap-aware: an element at 0.1s of a 10s
   * loop and a target of 9.9s are 0.2s apart across the boundary, not 9.8s,
   * and seeking back across it would be the audible jump this exists to avoid.
   */
  private seekIfDrifted(
    element: MixerElement,
    target: number,
    loopPeriod: number | null | undefined = null,
  ): void {
    const direct = Math.abs(element.currentTime - target);
    const drift =
      loopPeriod && loopPeriod > 0
        ? Math.min(direct % loopPeriod, loopPeriod - (direct % loopPeriod))
        : direct;

    if (drift > DRIFT_TOLERANCE_SECONDS) {
      element.currentTime = target;
    }
  }

  private dispose(id: string): void {
    const element = this.elements.get(id);

    if (!element) {
      return;
    }

    element.pause();
    // Dropping the src releases the decoder and stops any in-flight fetch;
    // leaving it set keeps a buffer alive for a channel nobody can hear.
    //
    // removeAttribute + load, not `src = ""`. An empty src is not "no src": it
    // resolves against the document URL, so the element goes off and fetches
    // the page's own HTML as media, which fails as a decode error and leaves
    // the resource attached anyway. Removing the attribute and re-running the
    // load algorithm is what actually detaches it.
    element.removeAttribute("src");
    element.load();
    this.elements.delete(id);
  }
}
