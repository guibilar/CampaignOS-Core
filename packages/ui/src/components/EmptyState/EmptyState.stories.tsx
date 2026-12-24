import type { Meta, StoryObj } from "@storybook/react-vite";

import { Button } from "../Button/Button";
import { EmptyState } from "./EmptyState";

const meta = {
  title: "Components/EmptyState",
  component: EmptyState,
  tags: ["autodocs"],
} satisfies Meta<typeof EmptyState>;

export default meta;
type Story = StoryObj<typeof meta>;

// What a filtered list shows when nothing matched.
export const Inline: Story = {
  args: {
    children: "No matching entities.",
  },
};

export const Panel: Story = {
  args: {
    variant: "panel",
    title: "No campaigns yet",
    children: "Create one to start building your world.",
    action: <Button>New campaign</Button>,
  },
};

export const PanelWithoutAction: Story = {
  args: {
    variant: "panel",
    title: "No maps in this campaign",
    children: "A Storyteller can add one from the map window.",
  },
};
