import { render } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { useSubscription } from "urql";

import { ForceOpenImageListener } from "./ForceOpenImageListener";
import { useDesktopWindows } from "../lib/DesktopWindowsContext";
import { OnImageWindowForceOpenedDocument } from "../gql/graphql";
import { createDesktopWindowsStub } from "../lib/desktopWindowsStub";

vi.mock("urql", async (importOriginal) => {
  const actual = await importOriginal<typeof import("urql")>();
  return { ...actual, useSubscription: vi.fn() };
});

vi.mock("../lib/DesktopWindowsContext", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("../lib/DesktopWindowsContext")>();
  return { ...actual, useDesktopWindows: vi.fn() };
});

// A signed URL, an opaque id and a caption — deliberately nothing that names
// the record the picture hangs off.
const IMAGE_PAYLOAD = {
  id: "9f2c",
  url: "/shared-images/signed.token.here",
  caption: "A face at the window",
};

function setupSubscription(
  image: Partial<typeof IMAGE_PAYLOAD> | undefined = undefined,
) {
  vi.mocked(useSubscription).mockImplementation(((args: { query: unknown }) => {
    if (args.query === OnImageWindowForceOpenedDocument) {
      return [
        {
          data: image ? { imageWindowForceOpened: image } : undefined,
          fetching: false,
          stale: false,
        },
        vi.fn(),
      ];
    }
    throw new Error("Unexpected subscription in test");
  }) as never);
}

function setupDesktopWindows() {
  const openWindow = vi.fn();
  vi.mocked(useDesktopWindows).mockReturnValue(
    createDesktopWindowsStub({ openWindow }),
  );
  return { openWindow };
}

function openedWindow(openWindow: ReturnType<typeof vi.fn>) {
  return vi.mocked(openWindow).mock.calls[0][0] as {
    id: string;
    title: string;
    render: () => {
      props: { imageUrl: string; alt: string; share?: unknown };
    };
  };
}

beforeEach(() => {
  vi.clearAllMocks();
});

describe("ForceOpenImageListener", () => {
  it("renders nothing and opens no window before a payload arrives", () => {
    setupSubscription(undefined);
    const { openWindow } = setupDesktopWindows();

    const { container } = render(
      <ForceOpenImageListener campaignId="camp-1" />,
    );

    expect(container).toBeEmptyDOMElement();
    expect(openWindow).not.toHaveBeenCalled();
  });

  it("opens an image window titled with the caption, for any role", () => {
    setupSubscription(IMAGE_PAYLOAD);
    const { openWindow } = setupDesktopWindows();

    render(<ForceOpenImageListener campaignId="camp-1" />);

    expect(openWindow).toHaveBeenCalledTimes(1);
    expect(openedWindow(openWindow)).toMatchObject({
      id: "image:shared-9f2c",
      title: "A face at the window",
    });
  });

  it("falls back to a neutral title when no caption was typed", () => {
    setupSubscription({ ...IMAGE_PAYLOAD, caption: null as unknown as string });
    const { openWindow } = setupDesktopWindows();

    render(<ForceOpenImageListener campaignId="camp-1" />);

    expect(openedWindow(openWindow).title).toBe("Shared image");
  });

  // The point of the whole feature: a recipient is handed the picture and
  // nothing that says whose it is — no record id in the URL, no share action
  // to poke at, and an alt text that names the caption rather than a source.
  it("renders the image with no source and no share action", () => {
    setupSubscription(IMAGE_PAYLOAD);
    const { openWindow } = setupDesktopWindows();

    render(<ForceOpenImageListener campaignId="camp-1" />);

    const element = openedWindow(openWindow).render();
    expect(element.props.imageUrl).toContain("/shared-images/");
    expect(element.props.imageUrl).not.toContain("/uploads/");
    expect(element.props.alt).toBe("A face at the window");
    expect(element.props.share).toBeUndefined();
  });

  it("does not re-open the window on a re-render with the same payload reference", () => {
    setupSubscription(IMAGE_PAYLOAD);
    const { openWindow } = setupDesktopWindows();

    const { rerender } = render(<ForceOpenImageListener campaignId="camp-1" />);
    rerender(<ForceOpenImageListener campaignId="camp-1" />);

    expect(openWindow).toHaveBeenCalledTimes(1);
  });
});
