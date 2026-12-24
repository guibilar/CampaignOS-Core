import type { Meta, StoryObj } from "@storybook/react-vite";

import { ErrorBoundary } from "./ErrorBoundary";

function Boom(): never {
  throw new Error("The plugin returned state this window can't read.");
}

const meta = {
  title: "Components/ErrorBoundary",
  component: ErrorBoundary,
  tags: ["autodocs"],
} satisfies Meta<typeof ErrorBoundary>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Caught: Story = {
  args: {
    children: <Boom />,
  },
};

export const CustomFallback: Story = {
  args: {
    children: <Boom />,
    fallback: (error, reset) => (
      <div style={{ padding: 24 }}>
        <p>This window couldn’t be displayed: {error.message}</p>
        <button type="button" onClick={reset}>
          Reload the window
        </button>
      </div>
    ),
  },
};

export const NothingThrown: Story = {
  args: {
    children: <p style={{ padding: 24 }}>Ordinary content renders through.</p>,
  },
};
