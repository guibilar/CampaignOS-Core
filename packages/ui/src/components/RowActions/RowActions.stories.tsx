import { Check, Pencil, Trash2, X } from "lucide-react";
import type { Meta, StoryObj } from "@storybook/react-vite";
import { fn } from "storybook/test";

import { IconButton } from "../IconButton/IconButton";
import { RowActions } from "./RowActions";

const meta = {
  title: "Components/RowActions",
  component: RowActions,
  tags: ["autodocs"],
  // Supplied by each story's own render, which has to provide the hover host
  // as well — but the type wants them here.
  args: { children: null },
} satisfies Meta<typeof RowActions>;

export default meta;
type Story = StoryObj<typeof meta>;

// The reveal is keyed on an ancestor carrying data-row-actions-host, which a
// CSS module can't name for the consumer — so a story has to supply the row
// too, or there is nothing to hover.
function Row({
  children,
  label,
}: {
  children: React.ReactNode;
  label: string;
}) {
  return (
    <div
      data-row-actions-host="true"
      style={{
        display: "flex",
        alignItems: "center",
        justifyContent: "space-between",
        gap: 12,
        padding: "8px 12px",
        border: "1px solid var(--border)",
        borderRadius: 8,
        width: 320,
      }}
    >
      <span>{label}</span>
      {children}
    </div>
  );
}

// Hover the row: the strip is in the DOM the whole time (so it is reachable
// by keyboard and announced), and only the treatment changes.
export const OnHover: Story = {
  render: (args) => (
    <Row label="Ashmoor Keep">
      <RowActions {...args}>
        <IconButton label="Edit" icon={Pencil} onClick={fn()} />
        <IconButton label="Delete" icon={Trash2} onClick={fn()} />
      </RowActions>
    </Row>
  ),
};

// A pending delete confirmation must never vanish because the pointer
// drifted off the row mid-decision.
export const Pinned: Story = {
  args: { pinned: true },
  render: (args) => (
    <Row label="Ashmoor Keep">
      <RowActions {...args}>
        <IconButton label="Confirm delete" icon={Check} onClick={fn()} />
        <IconButton label="Cancel" icon={X} onClick={fn()} />
      </RowActions>
    </Row>
  ),
};
