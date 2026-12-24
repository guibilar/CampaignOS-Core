import type { Decorator, Preview } from "@storybook/react-vite";

import "../src/tokens/tokens.css";
import { THEME_PRESETS } from "../src/tokens/presets";

const withTheme: Decorator = (Story, context) => {
  document.documentElement.dataset.theme = context.globals.theme as
    "light" | "dark";

  const preset = context.globals.preset as string;
  if (preset && preset !== "default") {
    document.documentElement.dataset.preset = preset;
  } else {
    delete document.documentElement.dataset.preset;
  }

  return <Story />;
};

const preview: Preview = {
  parameters: {
    controls: {
      matchers: {
        color: /(background|color)$/i,
        date: /Date$/i,
      },
    },
    a11y: {
      // 'todo' - show a11y violations in the test UI only
      // 'error' - fail CI on a11y violations
      // 'off' - skip a11y checks entirely
      test: "todo",
    },
  },
  globalTypes: {
    theme: {
      description: "Design token theme",
      toolbar: {
        title: "Theme",
        icon: "circlehollow",
        items: [
          { value: "light", icon: "sun", title: "Light" },
          { value: "dark", icon: "moon", title: "Dark" },
        ],
        dynamicTitle: true,
      },
    },
    preset: {
      description:
        "Color preset ([data-preset]) — built-in accent presets " +
        "and any plugin-contributed theme registered elsewhere in the app",
      toolbar: {
        title: "Preset",
        icon: "paintbrush",
        items: THEME_PRESETS.map((preset) => ({
          value: preset.key,
          title: preset.label,
        })),
        dynamicTitle: true,
      },
    },
  },
  initialGlobals: {
    theme: "light",
    preset: "default",
  },
  decorators: [withTheme],
};

export default preview;
