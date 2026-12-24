import { afterEach, describe, expect, it, vi } from "vitest";

import { playDiceRollHaptic } from "./diceRollHaptics";

// jsdom doesn't implement navigator.vibrate, so every case here installs the
// shape it wants and removes it again — including the "no motor at all"
// case, which is the default on desktop and on iOS and therefore the one
// most likely to break in the field.
function withVibrate(impl: (pattern: number | number[]) => boolean) {
  const vibrate = vi.fn(impl);
  Object.defineProperty(navigator, "vibrate", {
    value: vibrate,
    configurable: true,
    writable: true,
  });
  return vibrate;
}

afterEach(() => {
  Reflect.deleteProperty(navigator, "vibrate");
});

describe("playDiceRollHaptic", () => {
  it("does nothing when the platform has no vibration API", () => {
    // The assertion is that this doesn't throw — iOS Safari and every
    // desktop browser take this path on every single roll.
    expect(() => playDiceRollHaptic("success")).not.toThrow();
  });

  it("vibrates a distinct pattern per outcome tier", () => {
    const vibrate = withVibrate(() => true);

    playDiceRollHaptic("critical");
    playDiceRollHaptic("success");
    playDiceRollHaptic("failure");
    playDiceRollHaptic("fumble");

    const patterns = vibrate.mock.calls.map(([pattern]) =>
      JSON.stringify(pattern),
    );
    // Success and failure deliberately share a single short pulse — the
    // distinction that earns its own shape is decisive vs ordinary, not
    // good vs bad, which a vibration motor can't convey anyway.
    expect(new Set(patterns).size).toBe(3);
    expect(patterns[0]).not.toBe(patterns[3]);
  });

  it("vibrates a neutral pulse for an unclassified roll", () => {
    const vibrate = withVibrate(() => true);

    playDiceRollHaptic(null);
    playDiceRollHaptic(undefined);

    expect(vibrate).toHaveBeenCalledTimes(2);
    expect(vibrate.mock.calls[0][0]).toBe(vibrate.mock.calls[1][0]);
    expect(typeof vibrate.mock.calls[0][0]).toBe("number");
  });

  it("swallows the throw Chrome raises without a prior user gesture", () => {
    withVibrate(() => {
      throw new Error("vibrate() requires user activation");
    });

    expect(() => playDiceRollHaptic("success")).not.toThrow();
  });
});
