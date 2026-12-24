import type { Meta, StoryObj } from "@storybook/react-vite";

import { Meter } from "./Meter";

const meta = {
  title: "Components/Meter",
  component: Meter,
  tags: ["autodocs"],
  args: { fraction: 0.6, band: "wounded", label: "Hit Points" },
} satisfies Meta<typeof Meter>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Default: Story = {
  render: (args) => (
    <div style={{ width: 240 }}>
      <Meter {...args} />
    </div>
  ),
};

// The four steps of the shared ramp — the same colours a combat bar and a
// countdown both draw from.
export const Bands: Story = {
  render: (args) => (
    <div
      style={{ width: 240, display: "flex", flexDirection: "column", gap: 8 }}
    >
      <Meter {...args} fraction={1} band="healthy" />
      <Meter {...args} fraction={0.6} band="wounded" />
      <Meter {...args} fraction={0.3} band="critical" />
      <Meter {...args} fraction={0.08} band="spent" />
    </div>
  ),
};

// A masked combatant: no value to disclose, so the band is what gets
// announced instead of a number the viewer isn't allowed to know.
export const Masked: Story = {
  args: { fraction: 0.66, band: "wounded", valueText: "Wounded" },
  render: (args) => (
    <div style={{ width: 240 }}>
      <Meter {...args} />
    </div>
  ),
};

export const AsProgress: Story = {
  args: { role: "progressbar", label: "Ritual progress", band: "healthy" },
  render: (args) => (
    <div style={{ width: 240 }}>
      <Meter {...args} />
    </div>
  ),
};
