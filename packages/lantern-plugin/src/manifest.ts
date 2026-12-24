import type { PluginManifest } from "@campaignos/plugin-sdk";

export const LANTERN_PLUGIN_ID = "lanternfall";

export const lanternManifest: PluginManifest = {
  id: LANTERN_PLUGIN_ID,
  name: "Lanternfall",
  version: "1.0.0",
  description:
    "A small original game about travellers who keep the road lamps lit. The reference plugin for CampaignOS.",
};
