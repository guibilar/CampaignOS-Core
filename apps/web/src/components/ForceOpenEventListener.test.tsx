import { render } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { useSubscription } from "urql";

import { ForceOpenEventListener } from "./ForceOpenEventListener";
import { useDesktopWindows } from "../lib/DesktopWindowsContext";
import { OnEventWindowForceOpenedDocument } from "../gql/graphql";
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

// id and title only — see the listener's own comment on why this payload is
// deliberately thin.
const EVENT_PAYLOAD = { id: "ev-1", title: "The Baron's offer" };

function setupSubscription(
  event: typeof EVENT_PAYLOAD | undefined = undefined,
) {
  vi.mocked(useSubscription).mockImplementation(((args: { query: unknown }) => {
    if (args.query === OnEventWindowForceOpenedDocument) {
      return [
        {
          data: event ? { eventWindowForceOpened: event } : undefined,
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

beforeEach(() => {
  vi.clearAllMocks();
});

describe("ForceOpenEventListener", () => {
  it("renders nothing and does not open a window when no payload has arrived", () => {
    setupSubscription(undefined);
    const { openWindow } = setupDesktopWindows();

    const { container } = render(
      <ForceOpenEventListener campaignId="camp-1" />,
    );

    expect(container).toBeEmptyDOMElement();
    expect(openWindow).not.toHaveBeenCalled();
  });

  it("opens the event window for a delivered subscription payload, for any role", () => {
    setupSubscription(EVENT_PAYLOAD);
    const { openWindow } = setupDesktopWindows();

    render(<ForceOpenEventListener campaignId="camp-1" />);

    expect(openWindow).toHaveBeenCalledTimes(1);
    expect(openWindow).toHaveBeenCalledWith(
      expect.objectContaining({
        id: "event:ev-1",
        title: "The Baron's offer",
      }),
    );
  });

  // The inverse of ForceOpenEntityListener's "seeded with exactly the entity
  // carried by the payload" assertion, and the test that pins the event
  // design: EventWindow is handed an id, not a payload, and fetches the body
  // itself — which only works because the server persisted the event as
  // PUBLIC before publishing.
  it("hands EventWindow only an id, not a seeded payload", () => {
    setupSubscription(EVENT_PAYLOAD);
    const { openWindow } = setupDesktopWindows();

    render(<ForceOpenEventListener campaignId="camp-1" />);

    const request = vi.mocked(openWindow).mock.calls[0][0] as {
      render: () => { props: { eventId: string; campaignId: string } };
    };
    const element = request.render();
    expect(element.props.eventId).toBe("ev-1");
    expect(element.props.campaignId).toBe("camp-1");
    expect(element.props).not.toHaveProperty("event");
  });

  it("does not re-open the window on a re-render with the same payload reference", () => {
    setupSubscription(EVENT_PAYLOAD);
    const { openWindow } = setupDesktopWindows();

    const { rerender } = render(<ForceOpenEventListener campaignId="camp-1" />);
    rerender(<ForceOpenEventListener campaignId="camp-1" />);

    expect(openWindow).toHaveBeenCalledTimes(1);
  });
});
