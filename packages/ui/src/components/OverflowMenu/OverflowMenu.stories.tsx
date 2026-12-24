import type { Meta, StoryObj } from "@storybook/react-vite";
import { ImagePlus, Radio, Trash2 } from "lucide-react";

import { OverflowMenu } from "./OverflowMenu";

const meta = {
  title: "Components/OverflowMenu",
  component: OverflowMenu,
  tags: ["autodocs"],
  args: {
    label: "More map actions",
  },
} satisfies Meta<typeof OverflowMenu>;

export default meta;
type Story = StoryObj<typeof meta>;

const sampleItems = (close: () => void) => (
  <>
    <button type="button" onClick={close}>
      <ImagePlus size={14} aria-hidden="true" />
      Replace Map Image
    </button>
    <button type="button" onClick={close}>
      <Trash2 size={14} aria-hidden="true" />
      Remove Map Image
    </button>
    <hr />
    <button type="button" onClick={close}>
      <Radio size={14} aria-hidden="true" />
      Sync view to players
    </button>
  </>
);

export const Default: Story = {
  args: {
    children: sampleItems,
  },
  render: (args) => <OverflowMenu {...args} />,
};

// Reproduces the MapsWindow layout that originally broke: the trigger sits
// in the last row of a scrollable (`overflow: auto`) window body. A
// downward-opening panel there gets clipped by the scroll container and
// never becomes visible — placement="up" is the fix.
export const AtBottomOfScrollableWindow: Story = {
  args: {
    placement: "up",
    children: sampleItems,
  },
  render: (args) => (
    <div
      style={{
        width: 420,
        height: 240,
        overflow: "auto",
        border: "1px solid var(--border)",
        display: "flex",
        flexDirection: "column",
      }}
    >
      <div style={{ flex: 1, padding: 12 }}>Window content (e.g. the map)</div>
      <div
        style={{
          flexShrink: 0,
          display: "flex",
          justifyContent: "flex-end",
          padding: 8,
          borderTop: "1px solid var(--border)",
        }}
      >
        <OverflowMenu {...args} />
      </div>
    </div>
  ),
};
