import { describe, expect, it } from "vitest";

import { CHANNEL_CODECS } from "./channelCodecs";

describe("CHANNEL_CODECS.pluginStateChanged", () => {
  // A plugin's state has no size bound — a 20-combatant fight runs past
  // NOTIFY's 8000 bytes — so it must not ride inside the envelope.
  it("encodes the slot's scope only, never the state", async () => {
    const codec = CHANNEL_CODECS.pluginStateChanged;
    const encoded = codec.encode({
      campaignId: "campaign-1",
      pluginId: "lanternfall",
      key: "combatEncounter",
      state: "x".repeat(50_000),
    });

    expect(JSON.stringify(encoded).length).toBeLessThan(200);
    await expect(codec.decode(encoded)).resolves.toEqual({
      campaignId: "campaign-1",
      pluginId: "lanternfall",
      key: "combatEncounter",
      state: null,
      stateByReference: true,
    });
  });
});
