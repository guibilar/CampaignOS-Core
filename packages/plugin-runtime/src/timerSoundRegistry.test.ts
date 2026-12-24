import { Plugin } from "@campaignos/plugin-sdk";
import { describe, expect, it } from "vitest";
import { createPluginRegistry } from "./PluginRegistry";
import {
  isKnownTimerSoundKeyForSystem,
  listAllTimerSoundPacks,
} from "./timerSoundRegistry";

const lanternStub: Plugin = {
  manifest: {
    id: "lanternfall",
    name: "Lanternfall",
    version: "1.0.0",
  },
  timerSoundPacks: [
    {
      key: "lantern-bell",
      label: "Bell",
      description: "Low drones and a distant bell.",
    },
  ],
};

const packlessStub: Plugin = {
  manifest: { id: "otherworld", name: "Ranger", version: "1.0.0" },
};

describe("listAllTimerSoundPacks", () => {
  it("returns an empty list when no plugin declares a pack", () => {
    const registry = createPluginRegistry([packlessStub]);
    expect(listAllTimerSoundPacks(registry)).toEqual([]);
  });

  it("flattens every registered plugin's packs, tagged with pluginId", () => {
    const registry = createPluginRegistry([lanternStub, packlessStub]);
    const packs = listAllTimerSoundPacks(registry);

    expect(packs).toHaveLength(1);
    expect(packs[0].key).toBe("lantern-bell");
    expect(packs[0].pluginId).toBe("lanternfall");
  });
});

describe("isKnownTimerSoundKeyForSystem", () => {
  it("accepts a pack key when the campaign declares the owning system", () => {
    const registry = createPluginRegistry([lanternStub]);
    expect(
      isKnownTimerSoundKeyForSystem("lantern-bell", registry, "lanternfall"),
    ).toBe(true);
  });

  it("denies a pack key for a campaign with no system", () => {
    const registry = createPluginRegistry([lanternStub]);
    expect(isKnownTimerSoundKeyForSystem("lantern-bell", registry, null)).toBe(
      false,
    );
  });

  it("denies a pack key for a campaign declaring a different system", () => {
    const registry = createPluginRegistry([lanternStub, packlessStub]);
    expect(
      isKnownTimerSoundKeyForSystem("lantern-bell", registry, "otherworld"),
    ).toBe(false);
  });

  it("denies an unknown key regardless of system", () => {
    const registry = createPluginRegistry([lanternStub]);
    expect(
      isKnownTimerSoundKeyForSystem("made-up", registry, "lanternfall"),
    ).toBe(false);
  });
});
