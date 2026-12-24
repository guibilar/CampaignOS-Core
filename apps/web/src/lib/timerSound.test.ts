import { beforeEach, describe, expect, it, vi } from "vitest";

const unlocks: string[] = [];
// What the next unlock attempts resolve to: whether the browser allowed them.
const unlockResults: boolean[] = [];

vi.mock("./soundEffect", () => ({
  createSoundEffectCache:
    (urlFor: (style: string, cue: string) => string) =>
    (style: string, cue: string) => ({
      play: vi.fn(),
      unlock: () => {
        unlocks.push(urlFor(style, cue));
        return Promise.resolve(unlockResults.shift() ?? true);
      },
    }),
}));

const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

vi.mock("./knownPluginModules", () => ({ KNOWN_PLUGIN_MODULES: {} }));

async function load() {
  vi.resetModules();
  return import("./timerSound");
}

beforeEach(() => {
  unlocks.length = 0;
  unlockResults.length = 0;
});

describe("primeTimerCompleteAudio", () => {
  it("unlocks the active style's chime once, then no-ops on later gestures", async () => {
    const sound = await load();
    sound.primeTimerCompleteAudio();
    sound.primeTimerCompleteAudio();
    await settle();
    sound.primeTimerCompleteAudio();
    expect(unlocks).toEqual(["/sounds/timers/default/timer-complete.wav"]);
  });

  it("retries on the next gesture when the browser refused the unlock", async () => {
    const sound = await load();
    unlockResults.push(false);
    sound.primeTimerCompleteAudio();
    await settle();
    sound.primeTimerCompleteAudio();
    await settle();
    sound.primeTimerCompleteAudio();
    expect(unlocks).toHaveLength(2);
  });

  it("unlocks again after the campaign switches to another style", async () => {
    const sound = await load();
    sound.primeTimerCompleteAudio();
    await settle();
    sound.setTimerSoundStyle("retro");
    sound.primeTimerCompleteAudio();
    await settle();
    sound.primeTimerCompleteAudio();
    expect(unlocks).toEqual([
      "/sounds/timers/default/timer-complete.wav",
      "/sounds/timers/retro/timer-complete.wav",
    ]);
  });

  it("treats a timer control's unlock or the owner's preview as already primed", async () => {
    const sound = await load();
    sound.unlockTimerCompleteAudio();
    await settle();
    sound.primeTimerCompleteAudio();
    expect(unlocks).toHaveLength(1);

    sound.previewTimerCompleteSound("retro");
    sound.setTimerSoundStyle("retro");
    sound.primeTimerCompleteAudio();
    expect(unlocks).toHaveLength(1);
  });
});
