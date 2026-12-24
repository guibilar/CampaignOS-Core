import { useState } from "react";
import type { ComponentProps } from "react";
import type { Meta, StoryObj } from "@storybook/react-vite";
import { fn } from "storybook/test";

import { SegmentedControl } from "./SegmentedControl";

const meta = {
  title: "Components/SegmentedControl",
  component: SegmentedControl,
  tags: ["autodocs"],
  args: {
    "aria-label": "Sort by",
    onChange: fn(),
    options: [
      { value: "name", label: "Name" },
      { value: "recent", label: "Recent" },
      { value: "type", label: "Type" },
    ],
    value: "name",
  },
} satisfies Meta<typeof SegmentedControl>;

export default meta;
type Story = StoryObj<typeof meta>;

// Stateful so the pressed treatment is actually reachable — the point of
// this control over four hand-rolled copies is that only one is ever on,
// and that it says so to a screen reader rather than only to the eye.
function Interactive(args: ComponentProps<typeof SegmentedControl>) {
  const [value, setValue] = useState(args.value);
  return (
    <SegmentedControl
      {...args}
      value={value}
      onChange={(next) => {
        setValue(next);
        args.onChange(next);
      }}
    />
  );
}

export const Default: Story = {
  render: (args) => <Interactive {...args} />,
};

export const Small: Story = {
  args: { size: "sm" },
  render: (args) => <Interactive {...args} />,
};

export const TwoUp: Story = {
  args: {
    "aria-label": "View",
    options: [
      { value: "list", label: "List" },
      { value: "grid", label: "Grid" },
    ],
    value: "list",
  },
  render: (args) => <Interactive {...args} />,
};
