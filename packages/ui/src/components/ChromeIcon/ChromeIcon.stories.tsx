import { Minus, Square, X } from "lucide-react";
import type { Meta, StoryObj } from "@storybook/react-vite";

import { ChromeIcon } from "./ChromeIcon";
import { ChromeIconName } from "@campaignos/plugin-sdk/theme-assets";

const meta = {
  title: "Components/ChromeIcon",
  component: ChromeIcon,
  tags: ["autodocs"],
  args: { name: ChromeIconName.WINDOW_CLOSE, fallback: X, size: 16 },
} satisfies Meta<typeof ChromeIcon>;

export default meta;
type Story = StoryObj<typeof meta>;

// With no plugin theme active, every chrome icon renders its lucide
// fallback — which is what the app looks like out of the box. A plugin
// theme swaps them at runtime via the registry (setChromeIconOverride),
// so there is nothing to toggle here in isolation.
export const Fallbacks: Story = {
  render: (args) => (
    <div style={{ display: "flex", gap: 12, alignItems: "center" }}>
      <ChromeIcon
        {...args}
        name={ChromeIconName.WINDOW_MINIMIZE}
        fallback={Minus}
      />
      <ChromeIcon
        {...args}
        name={ChromeIconName.WINDOW_MAXIMIZE}
        fallback={Square}
      />
      <ChromeIcon {...args} name={ChromeIconName.WINDOW_CLOSE} fallback={X} />
    </div>
  ),
};
