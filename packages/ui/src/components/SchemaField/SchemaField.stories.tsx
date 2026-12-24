import { useState } from "react";
import type { Meta, StoryObj } from "@storybook/react-vite";
import { fn } from "storybook/test";
import type { EntityFieldValue } from "@campaignos/plugin-sdk";

import { SchemaField } from "./SchemaField";

const meta = {
  title: "Components/SchemaField",
  component: SchemaField,
  tags: ["autodocs"],
  args: {
    id: "demo-field",
    disabled: false,
    onChange: fn(),
    field: { key: "name", label: "Name", type: "string" },
    value: "Jonah Ashcroft",
  },
} satisfies Meta<typeof SchemaField>;

export default meta;
type Story = StoryObj<typeof meta>;

function Interactive(args: React.ComponentProps<typeof SchemaField>) {
  const [value, setValue] = useState<EntityFieldValue>(args.value);
  return (
    <div style={{ width: 280 }}>
      <SchemaField
        {...args}
        value={value}
        onChange={(next) => {
          setValue(next);
          args.onChange(next);
        }}
      />
    </div>
  );
}

// One story per branch of the type switch — this component's entire job is
// that a schema picks the control, and a plugin author reading this wants to
// see what each declared type actually renders as.
export const Text: Story = { render: (args) => <Interactive {...args} /> };

export const Multiline: Story = {
  args: {
    field: { key: "backstory", label: "Backstory", type: "text" },
    value: "Came north to find out why the lamps go dark.",
  },
  render: (args) => <Interactive {...args} />,
};

export const Number: Story = {
  args: {
    field: { key: "str", label: "STR", type: "number", min: 0, max: 100 },
    value: 65,
  },
  render: (args) => <Interactive {...args} />,
};

export const Boolean: Story = {
  args: {
    field: { key: "resting", label: "Resting", type: "boolean" },
    value: false,
  },
  render: (args) => <Interactive {...args} />,
};

export const Enum: Story = {
  args: {
    field: {
      key: "era",
      label: "Era",
      type: "enum",
      options: ["1920s", "1930s", "Modern"],
    },
    value: "1920s",
  },
  render: (args) => <Interactive {...args} />,
};

// A `string` field carrying options gets a datalist rather than a closed
// select: the catalog is a suggestion, and a value past it is still valid.
// This divergence is why the two copies of this component were merged.
export const SuggestedText: Story = {
  args: {
    field: {
      key: "occupation",
      label: "Occupation",
      type: "string",
      options: ["Antiquarian", "Author", "Dilettante"],
    },
    value: "",
  },
  render: (args) => <Interactive {...args} />,
};

export const Disabled: Story = {
  args: { disabled: true },
  render: (args) => <Interactive {...args} />,
};
