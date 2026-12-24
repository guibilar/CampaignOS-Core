import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useQuery, useSubscription } from "urql";

import { useReconnectRefetch } from "./useConnectionStatus";
import type { CombinedError } from "urql";

import {
  CampaignSoundscapeDocument,
  OnSoundscapeChangedDocument,
} from "../gql/graphql";
import type { OnSoundscapeChangedSubscription } from "../gql/graphql";
import { serverOffsetMs } from "../lib/campaignTimers";
import { AudioMixer } from "../lib/audioMixer";
import type { MixerElement, MixerLevels } from "../lib/audioMixer";
import { hasEndedAt } from "../lib/soundscape";
import type { SoundscapeChannelView, SoundscapeView } from "../lib/soundscape";

// Only while something is playing, and only to move a readout — the audio
// itself is driven by the elements, not by this. Matches useCampaignTimers.
const TICK_MS = 500;

// How often a joined listener re-checks every element against the mix while
// something is sounding. Reconcile otherwise only runs on a change, so a
// buffering stall — or an element whose clock runs a touch fast or slow — left
// this listener out of step with the table until the Storyteller next touched
// anything. The drift tolerance keeps a correct element from being re-seeked.
export const DRIFT_RECONCILE_MS = 30_000;

const LEVELS_KEY = "campaignos.soundscape.levels";

type AudioContextConstructor = new () => AudioContext;

function audioContextConstructor(): AudioContextConstructor | null {
  if (typeof window === "undefined") {
    return null;
  }
  const w = window as unknown as {
    AudioContext?: AudioContextConstructor;
    webkitAudioContext?: AudioContextConstructor;
  };
  return w.AudioContext ?? w.webkitAudioContext ?? null;
}

/**
 * Routes `element` through a Web Audio gain stage — the only volume control
 * iOS honours (it ignores HTMLMediaElement.volume) — when that is safe.
 *
 * Same-origin only: without CORS headers, which /uploads/ does not send, Web
 * Audio renders a cross-origin element as silence. That is the dev setup (SPA
 * and API on different ports); production serves both from one origin. Any
 * failure leaves the element as it was, driven through `volume` and `muted`.
 */
function attachGain(
  element: HTMLAudioElement,
  src: string,
  getContext: () => AudioContext | null,
): ((gain: number) => void) | undefined {
  try {
    if (new URL(src, window.location.href).origin !== window.location.origin) {
      return undefined;
    }
    const context = getContext();
    if (!context) {
      return undefined;
    }
    const gainNode = context.createGain();
    context.createMediaElementSource(element).connect(gainNode);
    gainNode.connect(context.destination);
    return (gain: number) => {
      gainNode.gain.value = gain;
    };
  } catch {
    return undefined;
  }
}

// One key holds every campaign's trims, keyed by channel id, and channels come
// and go all session. Bounded so a long-lived browser does not carry every
// channel it ever heard: the least recently set trims fall off first.
export const MAX_STORED_TRIMS = 200;

export interface UseCampaignSoundscapeResult {
  channels: SoundscapeChannelView[];
  maxChannels: number;
  serverNowMs: number;
  /**
   * The present in server time, computed on demand — the instant to reconcile
   * or seek against.
   *
   * `serverNowMs` above is the *corrected local* clock: it ticks, which is
   * what a readout needs, but its correction is applied from an effect and so
   * is still zero on the commit where a payload first arrives. This is right
   * immediately instead, because it needs no correction applied later, and it
   * keeps moving between payloads, because it advances by locally measured
   * elapsed time rather than being frozen at the last mutation.
   *
   * A callback rather than a value: it reads `Date.now()`, so it must be
   * called from an effect body or an event handler, never during render.
   * Stable, so depending on it never re-runs anything.
   */
  currentServerNowMs: () => number;
  /** True when the browser is refusing playback until a user gesture. */
  blocked: boolean;
  /**
   * Reports that playback was refused for want of a gesture.
   *
   * The mixer raises this itself through its own `onBlocked`; this exists for
   * the YouTube half of the mix, which is driven by an iframe the mixer never
   * touches and so has no other way to reach the same flag.
   */
  reportBlocked: () => void;
  /**
   * Whether this listener has opted into hearing the mix.
   *
   * False on every load, and nothing sounds until it is true. A campaign's
   * mix is persisted and derives a live playhead, so a client that simply
   * reconciled on mount would resume an ambience mid-scene the instant
   * someone opened the campaign — sound the listener never asked for,
   * arriving before they have any context for it.
   *
   * Note this is NOT the same as `blocked`. That is the browser refusing
   * autoplay; this is the listener not having asked. They coincide often
   * enough to share one control, but a page the user has already interacted
   * with is unblocked and still not joined.
   */
  joined: boolean;
  /** Opt in: joins the mix and clears an autoplay block in one gesture. */
  enableSound: () => void;
  master: number;
  setMaster: (value: number) => void;
  trimFor: (channelId: string) => number;
  setTrim: (channelId: string, value: number) => void;
  fetching: boolean;
  error?: CombinedError;
}

export interface StoredLevels {
  master: number;
  trims: Record<string, number>;
}

export interface UseCampaignSoundscapeOptions {
  /**
   * Whether this caller drives the audio, i.e. owns the HTMLAudioElements.
   *
   * Exactly one mount per campaign may say true, and that is SoundboardWidget,
   * which is mounted outside the window manager for precisely this reason. A
   * second driving caller is a second element per channel: every sound doubles
   * while both are mounted, and — since DesktopBoard unmounts a minimized
   * window's content — minimizing and reopening tears its elements down and
   * re-adopts them, which sounds like the mix restarting itself.
   *
   * A read-only caller still gets the live channel list; it just does not
   * touch a mixer.
   */
  drive?: boolean;
}

function latestSnapshot(
  pushed: SoundscapeView | undefined,
  queried: SoundscapeView | undefined,
): SoundscapeView | undefined {
  if (!pushed || !queried) return pushed ?? queried;
  // Ties go to the push, which is what this preferred before the comparison.
  return Date.parse(queried.serverNow) > Date.parse(pushed.serverNow)
    ? queried
    : pushed;
}

/**
 * Reads a campaign's mix, keeps it live, and drives the audio.
 *
 * Query plus subscription, exactly as `useCampaignTimers` does: the query is
 * what makes a reload or a late join correct, the subscription is what keeps
 * it correct afterwards. Since every event carries the whole mix, the two
 * merge by simple replacement rather than by keyed override.
 */
export function useCampaignSoundscape(
  campaignId: string | undefined,
  options: UseCampaignSoundscapeOptions = {},
): UseCampaignSoundscapeResult {
  const drive = options.drive ?? false;

  const [{ data, fetching, error, stale }, reexecute] = useQuery({
    query: CampaignSoundscapeDocument,
    variables: { campaignId: campaignId ?? "" },
    pause: !campaignId,
    requestPolicy: "cache-and-network",
  });

  // The mix is persisted and every event carries the whole set, so one re-read
  // on the way back from a drop restores the exact state of the table — which
  // is the same reason a player who reloads mid-scene rejoins the soundscape
  // rather than dropping into silence.
  useReconnectRefetch(
    useCallback(
      () => reexecute({ requestPolicy: "network-only" }),
      [reexecute],
    ),
  );

  const [{ data: pushed }] = useSubscription<OnSoundscapeChangedSubscription>({
    query: OnSoundscapeChangedDocument,
    variables: { campaignId: campaignId ?? "" },
    pause: !campaignId,
  });

  // Last write wins, by the server's own clock — there is no per-channel merge
  // to do because the server sends the whole set every time. "Latest by
  // serverNow" rather than "pushed beats queried": urql keeps the last push
  // across a reconnect, so preferring it would leave the reconnect re-read
  // unable to replace a snapshot from before the drop.
  const pushedSnapshot = pushed?.soundscapeChanged;
  const queriedSnapshot = data?.campaignSoundscape;
  const soundscape = useMemo(
    () =>
      latestSnapshot(pushedSnapshot ?? undefined, queriedSnapshot ?? undefined),
    [pushedSnapshot, queriedSnapshot],
  );

  const [levels, setLevels] = useState<StoredLevels>(() => readLevels());
  const [blocked, setBlocked] = useState(false);
  // Deliberately in-memory, so every page load starts silent. Persisting it
  // would mean only the very first join is quiet and every later one resumes
  // the mix unannounced — which is the behaviour this exists to stop.
  const [joined, setJoined] = useState(false);

  // The clock is state, not a value read during render: Date.now() is impure
  // and would make this hook's output depend on when React happened to render
  // it. Both pieces are written from effects, so render stays a pure function
  // of them. Same treatment as useCampaignTimers.
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [offsetMs, setOffsetMs] = useState(0);

  /**
   * The last payload's server instant paired with the local instant it landed
   * at — the two halves recorded together, in one place, so nothing can read
   * one without the other.
   *
   * A ref rather than state because the only consumers are effects and event
   * handlers, and because re-rendering on it would buy nothing: the pair is
   * written from the same effect that re-anchors the clock, which runs before
   * the reconcile effect on the very commit a payload lands.
   */
  const serverAnchorRef = useRef<{
    serverNowMs: number;
    receivedAtLocalMs: number;
  } | null>(null);

  /**
   * The present, in server time.
   *
   * The payload's instant advanced by locally *measured* elapsed time, which
   * is the only form that satisfies both halves of this hook's problem at
   * once: it needs no correction applied from a later effect, so it is right
   * on the first commit after a payload lands even on a machine whose clock is
   * minutes off, and it keeps moving between payloads, so a caller that fires
   * for some reason other than a new payload does not get an instant frozen at
   * the last mutation.
   *
   * A callback rather than a value: Date.now() is impure and must not be read
   * during render (see `nowMs`/`offsetMs` above), so every caller here is an
   * effect body or a click handler. Stable, so depending on it never re-runs
   * anything.
   */
  const currentServerNowMs = useCallback((): number => {
    const anchor = serverAnchorRef.current;

    if (!anchor) {
      // Nothing has been heard from the server yet, so there is no correction
      // to apply and the local clock is the best available answer. In practice
      // this only happens with an empty mix, where the instant goes unused.
      return Date.now();
    }

    return anchor.serverNowMs + (Date.now() - anchor.receivedAtLocalMs);
  }, []);

  const mixerRef = useRef<AudioMixer | null>(null);
  // One context for every element this hook drives; created with the first
  // element (normally inside the join click, so it starts running) and
  // resumed from enableSound in case it was created suspended.
  const audioContextRef = useRef<AudioContext | null>(null);
  const getAudioContext = useCallback((): AudioContext | null => {
    if (!audioContextRef.current) {
      const Context = audioContextConstructor();
      if (!Context) {
        return null;
      }
      try {
        audioContextRef.current = new Context();
      } catch {
        return null;
      }
    }
    return audioContextRef.current;
  }, []);

  // Built on demand rather than during render, and never at all for a
  // non-driving caller. On demand because the cleanup below nulls the ref:
  // under StrictMode the mount effect re-runs with no render in between, so a
  // mixer created only during render would leave the audio dead until
  // something else happened to re-render.
  const getMixer = useCallback((): AudioMixer | null => {
    if (!drive) {
      return null;
    }

    mixerRef.current ??= new AudioMixer({
      createElement: (src) => {
        const element = new Audio(src);
        // Deliberately NO crossOrigin. Setting it forces a CORS check that
        // the /uploads/ route does not answer, which turns a request that
        // would have succeeded into a blocked one — visible in dev, where the
        // SPA and API sit on different ports. It buys nothing here: the
        // element only plays the audio, never reads its samples, and the auth
        // cookie travels under the usual SameSite rules either way. In
        // production nginx serves both from one origin, so there is no
        // cross-origin request at all.
        element.preload = "auto";
        const setGain = attachGain(element, src, getAudioContext);
        // A real HTMLAudioElement already satisfies MixerElement, including
        // removeAttribute/load; the cast is only to narrow it to the slice the
        // mixer is allowed to touch.
        const mixerElement = element as unknown as MixerElement;
        if (setGain) {
          mixerElement.setGain = setGain;
        }
        return mixerElement;
      },
      onBlocked: () => setBlocked(true),
    });

    return mixerRef.current;
  }, [drive, getAudioContext]);

  // Never anchored on a cached reading: under cache-and-network a widget
  // mounted late is first handed the cached mix, whose `serverNow` is as old
  // as the page, and pairing it with today's local clock put every playing
  // channel's playhead wrong until the network answer landed. A pushed
  // snapshot is always fresh.
  const anchoredOnCache = stale === true && soundscape === queriedSnapshot;
  const serverNow = anchoredOnCache ? undefined : soundscape?.serverNow;

  // Parsed up here, above the effect that anchors on it, because the anchor
  // and the exported value have to be the same number — a second parse further
  // down is a second chance for the two to disagree.
  const parsedServerNowMs = serverNow ? Date.parse(serverNow) : null;
  const payloadNowMs =
    parsedServerNowMs === null || Number.isNaN(parsedServerNowMs)
      ? null
      : parsedServerNowMs;

  // Re-anchoring against the server's clock is the "subscribe to an external
  // system" case the set-state-in-effect rule allows; it only flags because
  // the calls sit in the effect body.
  useEffect(() => {
    if (!serverNow) {
      return;
    }

    const clientNow = Date.now();

    // Written here, and declared above the reconcile effect, for a reason
    // React guarantees: effects flush in hook-declaration order within a
    // commit, so the anchor is already the new payload's by the time reconcile
    // reads it — on the very commit that payload arrives. That is the property
    // the corrected local clock could not offer, since a state update only
    // reaches the reconcile effect on a later commit it has no reason to run.
    if (payloadNowMs !== null) {
      serverAnchorRef.current = {
        serverNowMs: payloadNowMs,
        receivedAtLocalMs: clientNow,
      };
    }

    // eslint-disable-next-line react-hooks/set-state-in-effect
    setOffsetMs(serverOffsetMs(serverNow, clientNow));
    setNowMs(clientNow);
  }, [serverNow, payloadNowMs]);

  const channels = useMemo(() => soundscape?.channels ?? [], [soundscape]);
  // Sounding, not merely stored as PLAYING: a finished one-shot stays PLAYING
  // forever (see hasEndedAt), and counting it kept the readout ticking for a
  // mix that had long gone quiet.
  const anyPlaying = channels.some(
    (channel) =>
      channel.state === "PLAYING" && !hasEndedAt(channel, nowMs + offsetMs),
  );

  const mixerLevels: MixerLevels = useMemo(
    () => ({ master: levels.master, trims: levels.trims }),
    [levels],
  );

  // Reconcile when the mix or this listener's levels change — NOT on every
  // tick. Once an element is playing it advances on its own, in step with the
  // derived position, so the only reasons to touch it are a real change from
  // the server or a level the listener moved.
  //
  // The instant is `currentServerNowMs()`, and both of the simpler answers are
  // wrong in ways that are audible. The corrected local clock is wrong on the
  // commit a payload first lands, because the correction arrives from an
  // effect and this effect has no reason to re-run once it does — a listener
  // whose machine clock was off reconciled a late join against the wrong time.
  // The payload's own instant fixes that and breaks the other end: it only
  // moves when the mix does, while this effect also runs on a level the
  // listener moved, so a slider nudged five minutes into a scene reconciled
  // against a five-minute-old instant. That seeks every element backwards, and
  // — far worse — makes `hasEndedAt` report a long-finished one-shot as still
  // running, which puts the mixer straight back into the replay behaviour that
  // guard exists to stop. Anchor plus locally measured elapsed time is right
  // immediately and never goes stale, so it satisfies both at once.
  //
  // `payloadNowMs` is consequently no longer read here and no longer a
  // dependency, which costs nothing: `channels` is re-derived from each new
  // snapshot, so a payload already re-runs this on its own account.
  useEffect(() => {
    if (!joined) {
      // Nothing sounds until the listener opts in — see `joined`.
      return;
    }

    getMixer()?.reconcile(channels, currentServerNowMs(), mixerLevels);
  }, [joined, channels, mixerLevels, getMixer, currentServerNowMs]);

  useEffect(() => {
    return () => {
      mixerRef.current?.disposeAll();
      // Cleared, not just emptied. Under StrictMode the mount effect runs
      // twice with a simulated unmount between; keeping the disposed instance
      // meant the second mount reused a mixer whose element map had been
      // emptied under it, re-adopting — and so replaying — every channel.
      // A null ref makes the next render build a clean one.
      mixerRef.current = null;
      const context = audioContextRef.current;
      audioContextRef.current = null;
      void context?.close().catch(() => {});
    };
  }, []);

  // See DRIFT_RECONCILE_MS. Only while joined and something is sounding.
  useEffect(() => {
    if (!joined || !anyPlaying) {
      return;
    }

    const id = window.setInterval(() => {
      mixerRef.current?.reconcile(channels, currentServerNowMs(), mixerLevels);
    }, DRIFT_RECONCILE_MS);

    return () => window.clearInterval(id);
  }, [joined, anyPlaying, channels, mixerLevels, currentServerNowMs]);

  // Only while something is sounding, and only to move the readout.
  useEffect(() => {
    if (!anyPlaying) {
      return;
    }

    const id = window.setInterval(() => setNowMs(Date.now()), TICK_MS);

    return () => window.clearInterval(id);
  }, [anyPlaying]);

  // Only the driving instance persists levels, and only it prunes them. A
  // read-only caller (SoundboardWindow) holds its own copy read once at mount;
  // writing that back — on mount, or after a prune — clobbered whatever the
  // widget had set since, reverting the listener's master and trims.
  useEffect(() => {
    if (!drive) {
      return;
    }

    writeLevels(levels);
  }, [drive, levels]);

  // A channel that leaves this campaign's mix is gone for good — a re-added
  // track gets a new channel id — so its trim is dead weight in the shared
  // key. Only ids this hook has itself seen in the mix are pruned: the key
  // also holds other campaigns' trims, which this campaign cannot judge.
  const seenChannelIdsRef = useRef<Set<string>>(new Set());
  useEffect(() => {
    if (!drive || anchoredOnCache || !soundscape) {
      return;
    }

    const current = new Set(channels.map((channel) => channel.id));
    const removed = [...seenChannelIdsRef.current].filter(
      (id) => !current.has(id),
    );
    seenChannelIdsRef.current = current;

    if (removed.length > 0) {
      setLevels((prev) => withoutTrims(prev, removed));
    }
  }, [drive, channels, soundscape, anchoredOnCache]);

  const reportBlocked = useCallback(() => setBlocked(true), []);

  const enableSound = useCallback(() => {
    setJoined(true);
    // The same live instant the reconcile effect uses, rather than the ticked
    // clock: this runs from a click handler, not from render, and the freshest
    // possible instant is what makes the resumed playhead land in the right
    // place. Someone joining an hour into a session is precisely the case a
    // frozen payload instant gets wrong.
    //
    // Both reasons for silence are cleared by the one gesture — the listener
    // opting in, and the browser wanting a gesture before it will play
    // anything. Splitting them into two controls would mean a listener could
    // press "join" and still hear nothing.
    // A context created outside a gesture starts suspended; this click is
    // the gesture that may resume it.
    void audioContextRef.current?.resume().catch(() => {});
    void getMixer()
      ?.unlock(channels, currentServerNowMs(), mixerLevels)
      .then(() => setBlocked(mixerRef.current?.isBlocked ?? false));
  }, [channels, mixerLevels, getMixer, currentServerNowMs]);

  return {
    channels,
    maxChannels: soundscape?.maxChannels ?? 0,
    serverNowMs: nowMs + offsetMs,
    currentServerNowMs,
    blocked,
    reportBlocked,
    joined,
    enableSound,
    master: levels.master,
    setMaster: (value) => setLevels((prev) => ({ ...prev, master: value })),
    trimFor: (channelId) => levels.trims[channelId] ?? 1,
    setTrim: (channelId, value) =>
      setLevels((prev) => withTrim(prev, channelId, value)),
    fetching,
    error,
  };
}

/**
 * Levels live in localStorage, not on the server and not in WorkspaceState.
 *
 * They are a property of this listener's speakers, not of the campaign — one
 * player turning the rain down must not turn it down for the table. Persisted
 * rather than in-memory because SoundboardWidget's sync opt-out was not, and
 * its own comment flags that as a gap: re-balancing after every reload is the
 * kind of small friction that stops a feature being used.
 */
function readLevels(): StoredLevels {
  try {
    const raw = window.localStorage.getItem(LEVELS_KEY);
    const parsed = raw ? (JSON.parse(raw) as Partial<StoredLevels>) : null;

    return {
      master: typeof parsed?.master === "number" ? parsed.master : 1,
      trims:
        parsed?.trims && typeof parsed.trims === "object" ? parsed.trims : {},
    };
  } catch {
    // A malformed or unavailable store (private mode, quota) must not stop
    // the mix playing at full volume.
    return { master: 1, trims: {} };
  }
}

/**
 * Records one trim, most recent last, and keeps the set bounded.
 *
 * A trim back at 1 is the default and is simply forgotten. Re-inserting the
 * key moves it to the end of the object's insertion order, which is what the
 * cap below evicts by.
 */
export function withTrim(
  levels: StoredLevels,
  channelId: string,
  value: number,
): StoredLevels {
  const rest = Object.entries(levels.trims).filter(([id]) => id !== channelId);

  if (value !== 1) {
    rest.push([channelId, value]);
  }

  return {
    ...levels,
    trims: Object.fromEntries(rest.slice(-MAX_STORED_TRIMS)),
  };
}

function withoutTrims(
  levels: StoredLevels,
  channelIds: readonly string[],
): StoredLevels {
  if (!channelIds.some((id) => id in levels.trims)) {
    return levels;
  }

  const drop = new Set(channelIds);

  return {
    ...levels,
    trims: Object.fromEntries(
      Object.entries(levels.trims).filter(([id]) => !drop.has(id)),
    ),
  };
}

function writeLevels(levels: StoredLevels): void {
  try {
    window.localStorage.setItem(LEVELS_KEY, JSON.stringify(levels));
  } catch {
    // Nothing to do, and nothing worth interrupting playback for.
  }
}
