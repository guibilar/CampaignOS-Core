import type { Meta, StoryObj } from "@storybook/react-vite";

import { Button } from "../Button/Button";
import { SettingsSection } from "./SettingsSection";

const meta = {
  title: "Components/SettingsSection",
  component: SettingsSection,
  tags: ["autodocs"],
  args: {
    title: "API tokens",
    children: <Button variant="secondary">Create a token</Button>,
  },
} satisfies Meta<typeof SettingsSection>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Default: Story = {};

export const WithLede: Story = {
  args: {
    description:
      "Long-lived keys for scripts and integrations. Treat one like a password.",
  },
};

// The admin users table is a bare panel with no heading of its own.
export const Untitled: Story = {
  args: { title: undefined },
};
