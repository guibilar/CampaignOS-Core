// How loud every sound effect in the app plays. One number rather than three
// copies of 0.6: these are punctuation at a table, and they have to sit at
// the same level as each other or the quiet one just sounds broken.
const VOLUME = 0.6;

export interface SoundEffect {
  /**
   * Plays from the start, whether or not it was already playing. No-ops when
   * the platform has no Audio (SSR, a test environment without jsdom's media
   * shims) and when playback is refused.
   */
  play(): void;
  /**
   * Makes this effect playable later from outside a user gesture.
   *
   * Browsers only allow audio that started inside a real gesture's own call
   * stack, so anything triggered by an incoming subscription or a local timer
   * tick is silently blocked unless its element was primed first. Playing and
   * immediately pausing is the standard trick, and reusing that same element
   * for every later play() is what makes the unlock stick for the session.
   *
   * Call it synchronously from an actual click handler. An effect only ever
   * played BY a click doesn't need it — the click is its own permission.
   *
   * Resolves whether the unlock took: false when the browser refused playback
   * (NotAllowedError — the event wasn't a gesture it accepts, e.g. a touch
   * pointerdown on iOS), true otherwise. The AbortError the trick's own
   * pause() causes counts as success: play() was allowed, only interrupted.
   */
  unlock(): Promise<boolean>;
}

/**
 * One sound effect, created lazily and kept for the session.
 *
 * The three sound modules (dice, timers, session controls) each had their own
 * copy of this: the same lazy `new Audio()`, the same volume, the same
 * currentTime reset, the same play().catch(), and — twice, verbatim, one
 * citing the other — the same unlock trick. They had drifted to three
 * different answers about whether a blocked sound is worth a console warning.
 * It is: a silent catch made "no sound" impossible to diagnose, and none of
 * these are worth surfacing to a player as an error.
 *
 * `label` names the effect in those warnings, which is the whole reason a
 * warning helps ("Timer completion sound blocked" beats "playback failed").
 */
export function createSoundEffect(url: string, label: string): SoundEffect {
  let element: HTMLAudioElement | null = null;

  function get(): HTMLAudioElement | null {
    if (typeof window === "undefined" || typeof Audio === "undefined") {
      return null;
    }
    if (!element) {
      element = new Audio(url);
      element.volume = VOLUME;
    }
    return element;
  }

  return {
    play() {
      const audio = get();
      if (!audio) {
        return;
      }
      audio.currentTime = 0;
      audio.play().catch((error: unknown) => {
        console.warn(`${label} playback failed:`, error);
      });
    },

    unlock() {
      const audio = get();
      if (!audio) {
        return Promise.resolve(false);
      }
      const playing = audio.play();
      audio.pause();
      audio.currentTime = 0;
      if (!playing) {
        return Promise.resolve(true);
      }
      return playing.then(
        () => true,
        (error: unknown) => {
          // Expected in the common case — pause() right after play() always
          // rejects with an AbortError ("interrupted by a call to pause()"),
          // the trick working as intended. Logged rather than swallowed so a
          // genuine problem (missing file, unsupported format, autoplay
          // outright refused) still has a reason attached in the console.
          const name = (error as { name?: unknown } | null)?.name;
          if (name === "AbortError") {
            return true;
          }
          console.warn(`${label} unlock failed:`, error);
          return name !== "NotAllowedError";
        },
      );
    },
  };
}

/**
 * A family of effects sharing a URL scheme — the timer cues, which exist once
 * per (style, cue) and must resolve to the SAME element every time for a
 * given pair, since that is what the autoplay unlock binds to.
 */
export function createSoundEffectCache(
  urlFor: (style: string, cue: string) => string,
  labelFor: (style: string, cue: string) => string,
): (style: string, cue: string) => SoundEffect {
  const cache = new Map<string, SoundEffect>();

  return (style, cue) => {
    const key = `${style}/${cue}`;
    let effect = cache.get(key);
    if (!effect) {
      effect = createSoundEffect(urlFor(style, cue), labelFor(style, cue));
      cache.set(key, effect);
    }
    return effect;
  };
}
