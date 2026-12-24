import { beforeEach, describe, expect, it, vi } from "vitest";
import { AudioMixer } from "./audioMixer";
import type { MixerElement, MixerLevels } from "./audioMixer";
import type { SoundscapeChannelView } from "./soundscape";

const T0 = Date.parse("2024-01-01T00:00:00Z");
const at = (seconds: number) => T0 + seconds * 1000;

/**
 * Note `durationSeconds` and `endIfFinished()`.
 *
 * This stub used to have no notion of media ending: play() set paused = false
 * and nothing ever set it back. That made it unable to express the one
 * behaviour that breaks reconcile's idempotence — a real HTMLAudioElement that
 * reaches its end reports `paused === true` again, and play() on an ended
 * element seeks to the start before playing. The "is idempotent across
 * duplicate events" case below passed for years while the mixer was, in a real
 * browser, restarting every finished one-shot on every event.
 */
class FakeElement implements MixerElement {
  src = "";
  loop = false;
  volume = 1;
  muted = false;
  currentTime = 0;
  paused = true;
  playCalls = 0;
  pauseCalls = 0;
  rejectPlay = false;
  // What a refused play() rejects with. The browser's autoplay refusal is a
  // NotAllowedError; a pause landing mid-play is an AbortError.
  rejectWith = "NotAllowedError";
  removedAttributes: string[] = [];
  loadCalls = 0;
  /** Null means "unknown length", as it is for a YouTube-sourced channel. */
  durationSeconds: number | null = null;

  /**
   * Derived the way a real element's is: at (or clamped past) the end of a
   * non-looping, known-length file.
   */
  get ended(): boolean {
    return (
      !this.loop &&
      this.durationSeconds !== null &&
      this.currentTime >= this.durationSeconds
    );
  }

  constructor(src: string) {
    this.src = src;
  }

  /**
   * Advances the element to `seconds` and applies end-of-media if it lands
   * past the end, the way a real element would once playback got there.
   */
  endIfFinished(seconds: number): void {
    this.currentTime = seconds;

    if (
      !this.loop &&
      this.durationSeconds !== null &&
      seconds >= this.durationSeconds
    ) {
      this.currentTime = this.durationSeconds;
      this.paused = true;
    }
  }

  removeAttribute(name: string): void {
    this.removedAttributes.push(name);

    if (name === "src") {
      this.src = "";
    }
  }

  load(): void {
    this.loadCalls += 1;
  }

  async play(): Promise<void> {
    this.playCalls += 1;

    if (this.rejectPlay) {
      throw new DOMException("refused", this.rejectWith);
    }

    // HTML spec: play() on an ended element seeks to the start first.
    if (this.ended) {
      this.currentTime = 0;
    }

    this.paused = false;
  }

  pause(): void {
    this.pauseCalls += 1;
    this.paused = true;
  }
}

const created: FakeElement[] = [];
// Set before a reconcile to simulate a browser refusing autoplay until the
// page has been interacted with — the real failure mode this guards.
let refuseAutoplay = false;

function makeMixer(onBlocked?: () => void) {
  return new AudioMixer({
    createElement: (src) => {
      const element = new FakeElement(src);
      element.rejectPlay = refuseAutoplay;
      created.push(element);
      return element;
    },
    onBlocked,
  });
}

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
    state: "PAUSED",
    offsetSeconds: 0,
    startedAt: null,
    durationSeconds: 100,
    ...overrides,
  } as SoundscapeChannelView;
}

const levels: MixerLevels = { master: 1, trims: {} };

/** play() is caught asynchronously, so the flag lands a microtask later. */
async function flushMicrotasks(): Promise<void> {
  await Promise.resolve();
  await Promise.resolve();
}

beforeEach(() => {
  created.length = 0;
  refuseAutoplay = false;
});

describe("AudioMixer.reconcile", () => {
  it("creates one element per upload channel", () => {
    const mixer = makeMixer();

    mixer.reconcile([channel()], T0, levels);

    expect(created).toHaveLength(1);
    expect(created[0].src).toContain("/uploads/campaign-1/abc.mp3");
    expect(mixer.activeIds).toEqual(["channel-1"]);
  });

  it("reuses the element across repeated reconciles", () => {
    const mixer = makeMixer();

    mixer.reconcile([channel()], T0, levels);
    mixer.reconcile([channel()], at(5), levels);
    mixer.reconcile([channel()], at(10), levels);

    // Re-adopting would tear down the decoder and restart the audio.
    expect(created).toHaveLength(1);
  });

  it("plays a PLAYING channel and pauses a PAUSED one", () => {
    const mixer = makeMixer();

    mixer.reconcile(
      [channel({ state: "PLAYING", startedAt: new Date(T0).toISOString() })],
      at(1),
      levels,
    );
    expect(created[0].paused).toBe(false);

    mixer.reconcile(
      [channel({ state: "PAUSED", offsetSeconds: 1 })],
      at(1),
      levels,
    );
    expect(created[0].paused).toBe(true);
  });

  it("disposes a channel the server no longer lists", () => {
    const mixer = makeMixer();
    mixer.reconcile([channel()], T0, levels);

    mixer.reconcile([], at(1), levels);

    expect(mixer.activeIds).toEqual([]);
    expect(created[0].pauseCalls).toBeGreaterThan(0);
    // Releases the decoder and any in-flight fetch. Removing the attribute
    // and re-running the load algorithm is what detaches the resource —
    // `src = ""` would resolve against the document URL and send the element
    // off to fetch the page's own HTML as media instead.
    expect(created[0].removedAttributes).toContain("src");
    expect(created[0].loadCalls).toBe(1);
    expect(created[0].src).toBe("");
  });

  it("ignores YouTube channels, which the iframe player drives", () => {
    const mixer = makeMixer();

    mixer.reconcile(
      [
        channel({
          id: "yt",
          source: "YOUTUBE",
          trackId: null,
          trackUrl: null,
          videoId: "abc",
          durationSeconds: null,
        }),
      ],
      T0,
      levels,
    );

    expect(created).toHaveLength(0);
    expect(mixer.activeIds).toEqual([]);
  });

  // The property the whole whole-mix-per-event design depends on.
  it("is idempotent across duplicate events", () => {
    const mixer = makeMixer();
    const playing = channel({
      state: "PLAYING",
      startedAt: new Date(T0).toISOString(),
    });

    mixer.reconcile([playing], at(10), levels);
    const afterFirst = created[0].playCalls;
    mixer.reconcile([playing], at(10), levels);

    expect(created).toHaveLength(1);
    expect(created[0].playCalls).toBe(afterFirst);
  });

  // The server has no ENDED state — a finished one-shot stays PLAYING in the
  // database forever — so the client is the only thing that can tell "still
  // going" from "already over". These are the cases behind the reports of
  // sounds firing by themselves, firing in duplicate, and firing again on
  // rejoining a campaign.
  describe("a finished non-looping channel", () => {
    const finished = () =>
      channel({
        state: "PLAYING",
        startedAt: new Date(T0).toISOString(),
        durationSeconds: 30,
        loop: false,
      });

    it("is not restarted by a later reconcile", () => {
      const mixer = makeMixer();

      mixer.reconcile([finished()], at(10), levels);
      const element = created[0];
      element.durationSeconds = 30;
      const afterStart = element.playCalls;

      // The track runs out, exactly as it would in a browser: the element goes
      // back to paused with currentTime parked at the end.
      element.endIfFinished(30);
      expect(element.paused).toBe(true);

      // Any later event at all — another Storyteller's mutation, a cache
      // refetch, this listener nudging their own volume slider.
      mixer.reconcile([finished()], at(45), levels);

      expect(element.playCalls).toBe(afterStart);
      expect(element.currentTime).toBe(30);
    });

    it("does not restart when a second copy of the same track is played", () => {
      const mixer = makeMixer();
      const first = finished();
      const second = { ...finished(), id: "channel-2" };

      mixer.reconcile([first, second], at(10), levels);
      const [elementOne, elementTwo] = created;
      elementOne.durationSeconds = 30;
      elementTwo.durationSeconds = 30;

      // Copy one runs to the end; copy two is still going.
      elementOne.endIfFinished(30);
      const afterFirstRun = elementOne.playCalls;

      // Adding or playing anything republishes the whole mix, so every channel
      // is walked again — which is how one press used to sound every finished
      // copy at once.
      mixer.reconcile([first, second], at(40), levels);

      expect(elementOne.playCalls).toBe(afterFirstRun);
    });

    it("still starts a looping channel that has passed its duration", () => {
      const mixer = makeMixer();
      const looping = channel({
        state: "PLAYING",
        startedAt: new Date(T0).toISOString(),
        durationSeconds: 30,
        loop: true,
      });

      // Well past the end: a loop has no end to reach.
      mixer.reconcile([looping], at(95), levels);

      expect(created[0].playCalls).toBe(1);
      expect(created[0].paused).toBe(false);
    });

    it("still starts a channel of unknown length", () => {
      const mixer = makeMixer();
      const unknown = channel({
        state: "PLAYING",
        startedAt: new Date(T0).toISOString(),
        durationSeconds: null,
      });

      mixer.reconcile([unknown], at(500), levels);

      expect(created[0].playCalls).toBe(1);
    });

    it("plays again once the server restarts it from the top", () => {
      const mixer = makeMixer();

      mixer.reconcile([finished()], at(10), levels);
      const element = created[0];
      element.durationSeconds = 30;
      element.endIfFinished(30);

      // What the domain's SoundscapeChannel.play() actually writes on a press:
      // offsetSeconds back to 0 and a fresh anchor.
      mixer.reconcile(
        [
          channel({
            state: "PLAYING",
            startedAt: new Date(at(60)).toISOString(),
            offsetSeconds: 0,
            durationSeconds: 30,
          }),
        ],
        at(61),
        levels,
      );

      expect(element.playCalls).toBe(2);
    });

    it("is not restarted when the element ended slightly ahead of the server", () => {
      const mixer = makeMixer();

      mixer.reconcile([finished()], at(10), levels);
      const element = created[0];
      element.durationSeconds = 30;
      const afterStart = element.playCalls;

      // The element ran a little ahead and reached its end while the server's
      // playhead is still 0.3s short of it — inside the drift tolerance, so
      // no seek happens either.
      element.endIfFinished(30);
      mixer.reconcile([finished()], at(29.7), levels);

      expect(element.playCalls).toBe(afterStart);
      expect(element.currentTime).toBe(30);
    });

    it("is not restarted when the file is shorter than the stored duration", () => {
      const mixer = makeMixer();

      mixer.reconcile([finished()], at(10), levels);
      const element = created[0];
      // The real file is 20s; the server believes 30s.
      element.durationSeconds = 20;
      const afterStart = element.playCalls;

      element.endIfFinished(20);
      // The server's playhead is at 25 — far enough off to seek, but the seek
      // lands past the file's end, so the element is still ended.
      mixer.reconcile([finished()], at(25), levels);

      expect(element.playCalls).toBe(afterStart);
      expect(element.currentTime).not.toBe(0);
    });

    it("still restarts an ended element for a looping channel", () => {
      const mixer = makeMixer();
      const looping = channel({
        state: "PLAYING",
        startedAt: new Date(T0).toISOString(),
        durationSeconds: 30,
        loop: false,
      });

      mixer.reconcile([looping], at(10), levels);
      const element = created[0];
      element.durationSeconds = 30;
      element.endIfFinished(30);

      // Loop turned on: the element's `loop` flag flips too, and a looping
      // channel must keep sounding.
      mixer.reconcile([{ ...looping, loop: true }], at(30.2), levels);

      expect(element.playCalls).toBe(2);
    });
  });

  describe("volume", () => {
    it("multiplies mix, trim and master", () => {
      const mixer = makeMixer();

      mixer.reconcile([channel({ mixVolume: 0.5 })], T0, {
        master: 0.5,
        trims: { "channel-1": 0.5 },
      });

      expect(created[0].volume).toBeCloseTo(0.125);
    });

    // iOS ignores `volume` entirely; `muted` is the one level it honours.
    it("mutes the element when the effective level is zero", () => {
      const mixer = makeMixer();

      mixer.reconcile([channel({ mixVolume: 0.5 })], T0, {
        master: 0,
        trims: {},
      });
      expect(created[0].muted).toBe(true);

      mixer.reconcile([channel({ mixVolume: 0.5 })], T0, {
        master: 1,
        trims: {},
      });
      expect(created[0].muted).toBe(false);
    });

    it("drives a gain stage instead of `volume` when the element has one", () => {
      const gains: number[] = [];
      const mixer = new AudioMixer({
        createElement: (src) => {
          const element = new FakeElement(src) as FakeElement & {
            setGain: (gain: number) => void;
          };
          element.setGain = (gain) => gains.push(gain);
          created.push(element);
          return element;
        },
      });

      mixer.reconcile([channel({ mixVolume: 0.4 })], T0, {
        master: 0.5,
        trims: {},
      });

      expect(gains.at(-1)).toBeCloseTo(0.2);
      expect(created[0].volume).toBe(1);
    });

    it("treats a missing trim as 1", () => {
      const mixer = makeMixer();

      mixer.reconcile([channel({ mixVolume: 0.4 })], T0, {
        master: 1,
        trims: {},
      });

      expect(created[0].volume).toBeCloseTo(0.4);
    });
  });

  describe("drift correction", () => {
    it("seeks when the element is meaningfully behind", () => {
      const mixer = makeMixer();
      const playing = channel({
        state: "PLAYING",
        startedAt: new Date(T0).toISOString(),
        durationSeconds: null,
      });

      mixer.reconcile([playing], T0, levels);
      created[0].currentTime = 0;
      mixer.reconcile([playing], at(30), levels);

      expect(created[0].currentTime).toBeCloseTo(30);
    });

    // Assigning currentTime interrupts decoding, so correcting on every event
    // would turn steady ambience into a stutter.
    it("leaves a nearly-correct playhead alone", () => {
      const mixer = makeMixer();
      const playing = channel({
        state: "PLAYING",
        startedAt: new Date(T0).toISOString(),
        durationSeconds: null,
      });

      mixer.reconcile([playing], at(30), levels);
      created[0].currentTime = 30.1;
      mixer.reconcile([playing], at(30), levels);

      expect(created[0].currentTime).toBe(30.1);
    });

    it("wraps a looping channel's target", () => {
      const mixer = makeMixer();

      mixer.reconcile(
        [
          channel({
            state: "PLAYING",
            loop: true,
            durationSeconds: 100,
            startedAt: new Date(T0).toISOString(),
          }),
        ],
        at(250),
        levels,
      );

      expect(created[0].currentTime).toBeCloseTo(50);
    });

    // An element that has just looped round sits at 0.1s while the server's
    // wrapped target is 9.9s: 0.2s apart across the boundary, not 9.8s.
    // Measured straight-line, every reconcile around the loop point jumped
    // the element back across it.
    it("measures drift across a loop boundary the short way round", () => {
      const mixer = makeMixer();
      const looping = channel({
        state: "PLAYING",
        loop: true,
        durationSeconds: 10,
        startedAt: new Date(T0).toISOString(),
      });

      mixer.reconcile([looping], at(9.9), levels);
      created[0].currentTime = 0.1;
      mixer.reconcile([looping], at(9.9), levels);

      expect(created[0].currentTime).toBe(0.1);
    });

    it("still keeps a fractional loop period in step", () => {
      const mixer = makeMixer();

      mixer.reconcile(
        [
          channel({
            state: "PLAYING",
            loop: true,
            durationSeconds: 10.4,
            startedAt: new Date(T0).toISOString(),
          }),
        ],
        at(60),
        levels,
      );

      // 60s into a 10.4s loop is 8s into its sixth pass — not 0s, which a
      // whole-second (10s) period would have said.
      expect(created[0].currentTime).toBeCloseTo(8);
    });
  });

  describe("autoplay blocking", () => {
    const playing = () =>
      channel({ state: "PLAYING", startedAt: new Date(T0).toISOString() });

    it("records a refused play and reports it", async () => {
      const onBlocked = vi.fn();
      refuseAutoplay = true;
      const mixer = makeMixer(onBlocked);

      mixer.reconcile([playing()], T0, levels);
      await flushMicrotasks();

      expect(mixer.isBlocked).toBe(true);
      expect(onBlocked).toHaveBeenCalled();
    });

    // Pausing (or removing) a channel while its play() is still pending
    // rejects that play() with an AbortError; a broken track rejects with
    // NotSupportedError. Neither is fixed by a gesture.
    it("doesn't ask for a gesture when play() fails for any other reason", async () => {
      const onBlocked = vi.fn();
      const mixer = new AudioMixer({
        createElement: (src) => {
          const element = new FakeElement(src);
          element.rejectPlay = true;
          element.rejectWith = "AbortError";
          created.push(element);
          return element;
        },
        onBlocked,
      });

      mixer.reconcile([playing()], T0, levels);
      await flushMicrotasks();

      expect(mixer.isBlocked).toBe(false);
      expect(onBlocked).not.toHaveBeenCalled();
    });

    // The mix is otherwise correct, so a refusal must not throw or abandon
    // the rest of the reconcile.
    it("still applies volume and keeps the channel active when blocked", async () => {
      refuseAutoplay = true;
      const mixer = makeMixer();

      mixer.reconcile([{ ...playing(), mixVolume: 0.4 }], T0, levels);
      await flushMicrotasks();

      expect(mixer.activeIds).toEqual(["channel-1"]);
      expect(created[0].volume).toBeCloseTo(0.4);
    });

    it("clears the blocked flag and retries on unlock", async () => {
      refuseAutoplay = true;
      const mixer = makeMixer();
      mixer.reconcile([playing()], T0, levels);
      await flushMicrotasks();
      expect(mixer.isBlocked).toBe(true);

      // The gesture has happened; the browser will allow it now.
      created[0].rejectPlay = false;
      await mixer.unlock([playing()], at(2), levels);
      await flushMicrotasks();

      expect(mixer.isBlocked).toBe(false);
      expect(created[0].paused).toBe(false);
    });
  });

  it("disposeAll tears everything down", () => {
    const mixer = makeMixer();
    mixer.reconcile([channel(), channel({ id: "channel-2" })], T0, levels);

    mixer.disposeAll();

    expect(mixer.activeIds).toEqual([]);
  });
});
