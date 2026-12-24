import { useState } from "react";
import type { Meta, StoryObj } from "@storybook/react-vite";
import { fn } from "storybook/test";

import { TagListEditor } from "./TagListEditor";

const SUGGESTIONS = ["Fire", "Cold", "Poison", "Blunt weapons", "Sunlight"];

const meta = {
  title: "Components/TagListEditor",
  component: TagListEditor,
  tags: ["autodocs"],
  args: {
    addLabel: "Immunities",
    suggestions: SUGGESTIONS,
    tags: ["Fire", "Poison"],
    onChange: fn(),
    emptyHint: "No immunities recorded.",
  },
} satisfies Meta<typeof TagListEditor>;

export default meta;
type Story = StoryObj<typeof meta>;

function Interactive(args: React.ComponentProps<typeof TagListEditor>) {
  const [tags, setTags] = useState(args.tags);
  return (
    <div style={{ width: 320 }}>
      <TagListEditor
        {...args}
        tags={tags}
        onChange={(next) => {
          setTags(next);
          args.onChange(next);
        }}
      />
    </div>
  );
}

export const Default: Story = {
  render: (args) => <Interactive {...args} />,
};

// No catalog to pick from: the picker disappears and only free-text entry
// remains, which is what a field with no known values should look like.
export const FreeTextOnly: Story = {
  args: { suggestions: [] },
  render: (args) => <Interactive {...args} />,
};

export const Empty: Story = {
  args: { tags: [] },
  render: (args) => <Interactive {...args} />,
};

// Read-only: chips stay, every editing control goes.
export const Disabled: Story = {
  args: { disabled: true },
  render: (args) => <Interactive {...args} />,
};
