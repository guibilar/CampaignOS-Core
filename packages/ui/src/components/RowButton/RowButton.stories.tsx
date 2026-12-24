import type { Meta, StoryObj } from "@storybook/react-vite";
import { fn } from "storybook/test";

import { RowButton } from "./RowButton";

const meta = {
  title: "Components/RowButton",
  component: RowButton,
  tags: ["autodocs"],
  args: {
    onClick: fn(),
    children: "Ashmoor Keep",
  },
} satisfies Meta<typeof RowButton>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Default: Story = {};

export const WithMeta: Story = {
  render: (args) => (
    <div style={{ width: 280 }}>
      <RowButton {...args}>
        Ashmoor Keep
        <span style={{ fontSize: 11, opacity: 0.7 }}>LOCATION</span>
      </RowButton>
      <RowButton {...args}>
        Ser Halric
        <span style={{ fontSize: 11, opacity: 0.7 }}>NPC</span>
      </RowButton>
    </div>
  ),
};

// Title over preview, for list rows that need two lines.
export const Stacked: Story = {
  render: (args) => (
    <div style={{ width: 280 }}>
      <RowButton {...args} data-stacked="true">
        <span style={{ fontWeight: 600 }}>Session 12 recap</span>
        <span style={{ fontSize: 11, opacity: 0.7 }}>
          The party finally reached the pass…
        </span>
      </RowButton>
    </div>
  ),
};

export const Densities: Story = {
  render: (args) => (
    <div style={{ width: 280 }}>
      <RowButton {...args} density="compact">
        Compact
      </RowButton>
      <RowButton {...args} density="comfortable">
        Comfortable
      </RowButton>
    </div>
  ),
};
