import type { Meta, StoryObj } from "@storybook/react-vite";

import { UserAvatar } from "./UserAvatar";

const meta = {
  title: "Components/UserAvatar",
  component: UserAvatar,
  tags: ["autodocs"],
  args: { displayName: "Wren" },
} satisfies Meta<typeof UserAvatar>;

export default meta;
type Story = StoryObj<typeof meta>;

// No avatarUrl: the initial is the common case, since most members never
// upload a picture.
export const Initial: Story = {};

export const Sizes: Story = {
  render: (args) => (
    <div style={{ display: "flex", gap: 12, alignItems: "center" }}>
      <UserAvatar {...args} size={20} />
      <UserAvatar {...args} size={24} />
      <UserAvatar {...args} size={44} />
    </div>
  ),
};

export const Picture: Story = {
  args: {
    avatarUrl:
      "data:image/svg+xml;utf8," +
      encodeURIComponent(
        '<svg xmlns="http://www.w3.org/2000/svg" width="44" height="44">' +
          '<rect width="44" height="44" fill="%234a3aa7"/></svg>',
      ),
    size: 44,
  },
};
