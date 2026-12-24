import type { Meta, StoryObj } from "@storybook/react-vite";
import { fn } from "storybook/test";

import { ImageCropper } from "./ImageCropper";

// A real File, because the component renders from an object URL — a stub
// string would leave the stage empty. Built from a data URI rather than a
// fixture on disk so the story has no asset-loading step.
const SAMPLE_PNG =
  "iVBORw0KGgoAAAANSUhEUgAAAEAAAAAwCAYAAAC4wJK5AAAAX0lEQVR42u3PQREAAAgDINe/" +
  "9CvBBzcgQKfSxQIBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEB" +
  "AQEBAQEBAQEBAQEBAQEBAQEBgQ8DKV4AAf2Q4hkAAAAASUVORK5CYII=";

function sampleFile(name: string, type: string): File {
  const binary = atob(SAMPLE_PNG);
  const bytes = Uint8Array.from(binary, (character) => character.charCodeAt(0));
  return new File([bytes], name, { type });
}

const meta = {
  title: "Components/ImageCropper",
  component: ImageCropper,
  tags: ["autodocs"],
  args: {
    file: sampleFile("portrait.png", "image/png"),
    onCancel: fn(),
    onCropped: fn(),
    onUseOriginal: fn(),
  },
} satisfies Meta<typeof ImageCropper>;

export default meta;
type Story = StoryObj<typeof meta>;

/** The avatar shape: locked square, so no picker is rendered. */
export const Avatar: Story = {
  args: {
    aspect: 1,
    aspectOptions: [1],
  },
};

/** The entity portrait, which offers a taller frame and a free selection. */
export const EntityPortrait: Story = {
  args: {
    aspect: 1,
    aspectOptions: [1, 3 / 4, "free"],
  },
};

export const DesktopBackground: Story = {
  args: {
    aspect: 16 / 9,
    aspectOptions: [16 / 9, "free"],
  },
};

/** A GIF can't be re-encoded as a GIF, so the still-image notice shows. */
export const AnimatedSource: Story = {
  args: {
    file: sampleFile("banner.gif", "image/gif"),
    aspect: 16 / 9,
    aspectOptions: [16 / 9, "free"],
  },
};

export const Uploading: Story = {
  args: {
    aspect: 1,
    aspectOptions: [1],
    busy: true,
  },
};
