// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Mock } from "vitest";

import { createSoundEffect, createSoundEffectCache } from "./soundEffect";

// jsdom implements no media playback at all, so the element's own play/pause
// are stubbed. That is enough for what this file is about: which element a
// call resolves to, and whether a rejected play is swallowed.
let play: Mock<() => Promise<void>>;
let pause: Mock<() => void>;
let warn: Mock<(...args: unknown[]) => void>;

beforeEach(() => {
  play = vi.fn<() => Promise<void>>().mockResolvedValue(undefined);
  pause = vi.fn<() => void>();
  vi.spyOn(HTMLMediaElement.prototype, "play").mockImplementation(play);
  vi.spyOn(HTMLMediaElement.prototype, "pause").mockImplementation(pause);
  warn = vi
    .spyOn(console, "warn")
    .mockImplementation(() => {}) as unknown as Mock<
    (...args: unknown[]) => void
  >;
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("createSoundEffect", () => {
  it("does not touch the platform until something actually plays", () => {
    createSoundEffect("/sounds/x.mp3", "X");

    expect(play).not.toHaveBeenCalled();
  });

  it("plays from the start every time, including mid-playback", () => {
    const effect = createSoundEffect("/sounds/x.mp3", "X");

    effect.play();
    effect.play();

    expect(play).toHaveBeenCalledTimes(2);
  });

  // The whole reason the unlock has to reuse one element: the browser grants
  // permission to an element, not to a URL.
  it("reuses one element across play and unlock", () => {
    const effect = createSoundEffect("/sounds/x.mp3", "X");

    effect.unlock();
    effect.play();

    const elements = new Set(play.mock.instances);
    expect(elements.size).toBe(1);
  });

  it("primes the element by playing and immediately pausing", () => {
    const effect = createSoundEffect("/sounds/x.mp3", "X");

    effect.unlock();

    expect(play).toHaveBeenCalledTimes(1);
    expect(pause).toHaveBeenCalledTimes(1);
  });

  // A missed sound is never worth surfacing to a player as an error — but
  // swallowing it silently is what made "no sound" undiagnosable, which is
  // why the label is in the message.
  it("warns rather than throwing when playback is refused", async () => {
    play.mockRejectedValue(new Error("NotAllowedError"));
    const effect = createSoundEffect("/sounds/x.mp3", "X");

    expect(() => effect.play()).not.toThrow();
    await vi.waitFor(() =>
      expect(warn).toHaveBeenCalledWith(
        "X playback failed:",
        expect.any(Error),
      ),
    );
  });

  it("warns rather than throwing when the unlock is refused", async () => {
    play.mockRejectedValue(new Error("AbortError"));
    const effect = createSoundEffect("/sounds/x.mp3", "X");

    expect(() => effect.unlock()).not.toThrow();
    await vi.waitFor(() =>
      expect(warn).toHaveBeenCalledWith("X unlock failed:", expect.any(Error)),
    );
  });
});

describe("unlock result", () => {
  function named(name: string): Error {
    const error = new Error(name);
    error.name = name;
    return error;
  }

  it("resolves true when playback was allowed", async () => {
    await expect(createSoundEffect("/x.mp3", "X").unlock()).resolves.toBe(true);
  });

  // The trick's own pause() interrupts play() with an AbortError: playback
  // WAS allowed, so the element is unlocked.
  it("treats the trick's AbortError as unlocked", async () => {
    play.mockRejectedValue(named("AbortError"));
    await expect(createSoundEffect("/x.mp3", "X").unlock()).resolves.toBe(true);
    expect(warn).not.toHaveBeenCalled();
  });

  // Not a gesture the browser accepts (a touch pointerdown on iOS): the
  // caller must try again on the next one.
  it("resolves false when the browser refused playback", async () => {
    play.mockRejectedValue(named("NotAllowedError"));
    await expect(createSoundEffect("/x.mp3", "X").unlock()).resolves.toBe(
      false,
    );
  });
});

describe("createSoundEffectCache", () => {
  it("returns the same effect for a repeated key", () => {
    const cue = createSoundEffectCache(
      (style, name) => `/sounds/${style}/${name}.wav`,
      (style, name) => `${style} ${name}`,
    );

    expect(cue("default", "complete")).toBe(cue("default", "complete"));
  });

  // A style switch must not lose the unlock the previous style was given —
  // it stays warm in case the owner switches back.
  it("keeps a separate effect per style", () => {
    const cue = createSoundEffectCache(
      (style, name) => `/sounds/${style}/${name}.wav`,
      (style, name) => `${style} ${name}`,
    );

    expect(cue("default", "complete")).not.toBe(cue("wood", "complete"));
  });
});
