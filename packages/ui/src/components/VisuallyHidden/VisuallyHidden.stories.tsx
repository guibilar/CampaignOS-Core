import type { Meta, StoryObj } from "@storybook/react-vite";

import { VisuallyHidden } from "./VisuallyHidden";

const meta = {
  title: "Components/VisuallyHidden",
  component: VisuallyHidden,
  tags: ["autodocs"],
} satisfies Meta<typeof VisuallyHidden>;

export default meta;
type Story = StoryObj<typeof meta>;

// Nothing to look at, which is the point — inspect the accessibility panel
// (or the DOM) to see the text a screen reader gets.
export const Default: Story = {
  render: () => (
    <p>
      Rolled 17 <VisuallyHidden>out of a possible 20</VisuallyHidden>
    </p>
  ),
};

// The usual job: giving an icon-only column header a name.
export const TableHeader: Story = {
  render: () => (
    <table>
      <thead>
        <tr>
          <th>Skill</th>
          <th>
            <span aria-hidden="true">✓</span>
            <VisuallyHidden>Used successfully</VisuallyHidden>
          </th>
        </tr>
      </thead>
    </table>
  ),
};
