import { describe, expect, it } from "vitest";
import {
  ALL_TIMER_SOUND_STYLES,
  isKnownTimerSoundStyleKey,
  timerSoundStylesForSystem,
} from "./timerSoundStyles";

describe("timerSoundStylesForSystem", () => {
  it("offers only the built-ins to a campaign with no system", () => {
    const styles = timerSoundStylesForSystem(null);
    expect(styles.map((style) => style.key)).toEqual([
      "default",
      "wood",
      "chime",
    ]);
  });

  it("treats a still-loading systemId like no system", () => {
    expect(timerSoundStylesForSystem(undefined)).toEqual(
      timerSoundStylesForSystem(null),
    );
  });

  it("adds the Lanternfall pack for a Lanternfall campaign", () => {
    const styles = timerSoundStylesForSystem("lanternfall");
    expect(styles.map((style) => style.key)).toContain("lantern-bell");
  });

  it("hides another system's pack", () => {
    const styles = timerSoundStylesForSystem("otherworld");
    expect(styles.map((style) => style.key)).not.toContain("lantern-bell");
  });
});

describe("isKnownTimerSoundStyleKey", () => {
  it("knows every listed style", () => {
    for (const style of ALL_TIMER_SOUND_STYLES) {
      expect(isKnownTimerSoundStyleKey(style.key)).toBe(true);
    }
  });

  it("rejects an unknown key, so persisted orphans fall back to default", () => {
    expect(isKnownTimerSoundStyleKey("made-up")).toBe(false);
  });
});
