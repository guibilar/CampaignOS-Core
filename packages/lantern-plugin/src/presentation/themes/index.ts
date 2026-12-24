import type { PluginTheme } from "@campaignos/plugin-sdk";

export const LANTERN_THEMES: PluginTheme[] = [
  {
    key: "lantern-dusk",
    label: "Dusk",
    description: "Gilded parchment and a gold rule.",
    swatch: "#B8902E",
    supportsColorScheme: ["light", "dark"],
  },
  {
    key: "lantern-field",
    label: "Field",
    description: "Khaki dust and brass, for a long road.",
    swatch: "#9C6B2E",
    supportsColorScheme: ["light", "dark"],
  },
  {
    key: "lantern-night",
    label: "Night",
    description: "Olive canvas and hard corners, for when the lamps go out.",
    swatch: "#7A1F1F",
    supportsColorScheme: ["light", "dark"],
  },
];
