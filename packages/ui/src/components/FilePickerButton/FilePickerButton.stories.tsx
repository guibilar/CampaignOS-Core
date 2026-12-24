import type { Meta, StoryObj } from "@storybook/react-vite";
import { fn } from "storybook/test";

import { FilePickerButton } from "./FilePickerButton";

const meta = {
  title: "Components/FilePickerButton",
  component: FilePickerButton,
  tags: ["autodocs"],
  args: {
    onFileSelected: fn(),
    children: "Upload map image",
  },
} satisfies Meta<typeof FilePickerButton>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Default: Story = {};

export const RestrictedToImages: Story = {
  args: {
    accept: "image/jpeg,image/png,image/gif,image/webp",
  },
};

export const Disabled: Story = {
  args: {
    disabled: true,
  },
};
