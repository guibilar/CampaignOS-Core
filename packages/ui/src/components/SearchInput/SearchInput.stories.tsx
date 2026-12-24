import type { Meta, StoryObj } from "@storybook/react-vite";
import { fn } from "storybook/test";

import { SearchInput } from "./SearchInput";

const meta = {
  title: "Components/SearchInput",
  component: SearchInput,
  tags: ["autodocs"],
  args: {
    "aria-label": "Search entities",
    placeholder: "Search entities…",
    onChange: fn(),
  },
} satisfies Meta<typeof SearchInput>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Default: Story = {};

export const Sizes: Story = {
  render: (args) => (
    <div
      style={{ display: "flex", flexDirection: "column", gap: 12, width: 320 }}
    >
      <SearchInput {...args} size="sm" placeholder="Filter notes…" />
      <SearchInput {...args} size="md" />
      <SearchInput
        {...args}
        size="lg"
        placeholder="Search apps and entities…"
      />
    </div>
  ),
};
