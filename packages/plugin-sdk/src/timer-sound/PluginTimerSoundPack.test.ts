import { describe, expect, it } from "vitest";
import {
  PluginTimerSoundAssets,
  PluginTimerSoundPack,
  validatePluginTimerSoundAssets,
  validatePluginTimerSoundPack,
} from "./PluginTimerSoundPack";

const validPack: PluginTimerSoundPack = {
  key: "lantern-bell",
  label: "Bell",
  description: "Low drones and a distant bell.",
};

const validAssets: PluginTimerSoundAssets = {
  key: "lantern-bell",
  cues: {
    start: "/assets/start.wav",
    pause: "/assets/pause.wav",
    reset: "/assets/reset.wav",
    complete: "/assets/complete.wav",
  },
};

describe("validatePluginTimerSoundPack", () => {
  it("accepts a well-formed pack", () => {
    expect(() => validatePluginTimerSoundPack(validPack)).not.toThrow();
  });

  it("rejects a non-kebab-case key", () => {
    expect(() =>
      validatePluginTimerSoundPack({ ...validPack, key: "LanternBell" }),
    ).toThrow("kebab-case");
  });

  it("rejects an empty label", () => {
    expect(() =>
      validatePluginTimerSoundPack({ ...validPack, label: "  " }),
    ).toThrow("requires a label");
  });

  it.each(["default", "wood", "chime"])(
    "rejects the built-in pack key %s",
    (key) => {
      expect(() => validatePluginTimerSoundPack({ ...validPack, key })).toThrow(
        "built-in",
      );
    },
  );
});

describe("validatePluginTimerSoundAssets", () => {
  it("accepts a pack that covers every cue", () => {
    expect(() => validatePluginTimerSoundAssets(validAssets)).not.toThrow();
  });

  it("rejects a key that couldn't match a pack's", () => {
    expect(() =>
      validatePluginTimerSoundAssets({ ...validAssets, key: "LanternBell" }),
    ).toThrow("kebab-case");
  });

  // Half a pack is a style that changes character depending on which button
  // was pressed — there is no per-cue fallback to another pack.
  it("rejects a missing cue", () => {
    const cues = { ...validAssets.cues, reset: "" };
    expect(() =>
      validatePluginTimerSoundAssets({ ...validAssets, cues }),
    ).toThrow("missing a URL for the 'reset' cue");
  });
});
