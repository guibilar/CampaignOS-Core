import { render } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { useSubscription } from "urql";

import { ForceSyncViewportListener } from "./ForceSyncViewportListener";
import { useDesktopWindows } from "../lib/DesktopWindowsContext";
import { MapFocusContext } from "../lib/MapFocusContext";
import type { MapFocusApi } from "../lib/MapFocusContext";
import { OnForceSyncViewportDocument } from "../gql/graphql";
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

const SYNC = {
  campaignId: "camp-1",
  mapId: "map-2",
  center: { lat: 3, lng: 4 },
  zoom: 6,
  broadcasterId: "user-1",
};

function setupSubscription(event: typeof SYNC | undefined) {
  const subscribe = vi.mocked(useSubscription);
  subscribe.mockImplementation(((args: { query: unknown }) => {
    if (args.query === OnForceSyncViewportDocument) {
      return [
        {
          data: event ? { forceSyncViewport: event } : undefined,
          fetching: false,
          stale: false,
        },
        vi.fn(),
      ];
    }
    throw new Error("Unexpected subscription in test");
  }) as never);
  return subscribe;
}

function renderListener(layout: Record<string, unknown>, mapsEnabled = true) {
  const pushSync = vi.fn();
  const windows = {
    toggle: vi.fn(),
    restoreWindow: vi.fn(),
    bringToFront: vi.fn(),
  };
  vi.mocked(useDesktopWindows).mockReturnValue(
    createDesktopWindowsStub({ layout: layout as never, ...windows }),
  );
  const api: MapFocusApi = {
    request: null,
    focus: vi.fn(),
    handledRequestId: null,
    markHandled: vi.fn(),
    sync: null,
    pushSync,
    handledSyncId: null,
    markSyncHandled: vi.fn(),
  };
  render(
    <MapFocusContext.Provider value={api}>
      <ForceSyncViewportListener
        campaignId="camp-1"
        mapsEnabled={mapsEnabled}
      />
    </MapFocusContext.Provider>,
  );
  return { pushSync, ...windows };
}

beforeEach(() => {
  vi.clearAllMocks();
});

describe("ForceSyncViewportListener", () => {
  it("hands the view over and opens a closed Maps window", () => {
    setupSubscription(SYNC);
    const { pushSync, toggle } = renderListener({});

    expect(pushSync).toHaveBeenCalledWith({
      mapId: "map-2",
      viewport: { center: { lat: 3, lng: 4 }, zoom: 6 },
    });
    expect(toggle).toHaveBeenCalledWith("maps");
  });

  it("restores a minimized Maps window", () => {
    setupSubscription(SYNC);
    const { restoreWindow } = renderListener({
      maps: { hidden: false, minimized: true },
    });

    expect(restoreWindow).toHaveBeenCalledWith("maps");
  });

  it("raises an open Maps window", () => {
    setupSubscription(SYNC);
    const { bringToFront } = renderListener({
      maps: { hidden: false, minimized: false },
    });

    expect(bringToFront).toHaveBeenCalledWith("maps");
  });

  it("does nothing until a sync arrives", () => {
    setupSubscription(undefined);
    const { pushSync, toggle } = renderListener({});

    expect(pushSync).not.toHaveBeenCalled();
    expect(toggle).not.toHaveBeenCalled();
  });

  it("doesn't subscribe while the campaign has Maps switched off", () => {
    const subscribe = setupSubscription(undefined);
    renderListener({}, false);

    expect(subscribe).toHaveBeenCalledWith(
      expect.objectContaining({ pause: true }),
    );
  });
});
