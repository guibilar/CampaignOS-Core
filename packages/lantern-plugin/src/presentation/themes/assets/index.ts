import {
  ChromeIconName,
  type PluginThemeAssets,
} from "@campaignos/plugin-sdk/theme-assets";

// The heavy half of the themes: stylesheets and icons, loaded only when a
// theme is applied. The metadata half is ../index.ts, which is safe for the API.
const icons: PluginThemeAssets["icons"] = [
  {
    name: ChromeIconName.WINDOW_CLOSE,
    component: () =>
      import("./icons").then((mod) => ({ default: mod.LanternClose })),
  },
];

export const LANTERN_THEME_ASSETS: PluginThemeAssets[] = [
  {
    key: "lantern-dusk",
    stylesheet: () =>
      import("./dusk/style.css?raw").then((mod) => ({ default: mod.default })),
    icons,
  },
  {
    key: "lantern-field",
    stylesheet: () =>
      import("./field/style.css?raw").then((mod) => ({ default: mod.default })),
    icons,
  },
  {
    key: "lantern-night",
    stylesheet: () =>
      import("./night/style.css?raw").then((mod) => ({ default: mod.default })),
    icons,
  },
];
