import { useState } from "react";
import type { Meta, StoryObj } from "@storybook/react-vite";

import { Combobox } from "./Combobox";
import type { ComboboxOption } from "./Combobox";

const options: ComboboxOption[] = [
  { id: "e-1", label: "Carlos Mendoza", group: "Character" },
  { id: "e-2", label: "Beatriz Moreau", group: "Character" },
  { id: "e-3", label: "The Rack", group: "Location" },
  { id: "e-4", label: "River Council", group: "Organization" },
];

function ControlledCombobox(
  props: Omit<Parameters<typeof Combobox>[0], "value" | "onChange">,
) {
  const [value, setValue] = useState("");
  return <Combobox {...props} value={value} onChange={setValue} />;
}

const meta = {
  title: "Components/Combobox",
  component: ControlledCombobox,
  tags: ["autodocs"],
} satisfies Meta<typeof ControlledCombobox>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Default: Story = {
  args: {
    id: "combobox-default",
    options,
    placeholder: "Search entities…",
  },
};

export const Disabled: Story = {
  args: {
    id: "combobox-disabled",
    options,
    disabled: true,
  },
};

// The name alone doesn't say what the option costs, so the meta line rides
// along under it and is searchable too.
export const WithDescriptions: Story = {
  args: {
    id: "combobox-descriptions",
    placeholder: "Search gear…",
    options: [
      {
        id: "oil",
        label: "Oil flask",
        group: "Light",
        description: "2 coins · burns for one night",
      },
      {
        id: "chimney",
        label: "Spare glass chimney",
        group: "Light",
        description: "5 coins · fragile",
      },
      {
        id: "kit",
        label:
          "Lamplighter's road kit — a pole hook, a wick trimmer, a tin of matches, two flasks, and a folded oilcloth",
        group: "Bundles",
        description: "14 coins · heavy",
      },
    ],
  },
};
