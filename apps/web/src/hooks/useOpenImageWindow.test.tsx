import { useMemo, useState } from "react";
import type { ReactNode } from "react";
import { act, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { useOpenImageWindow } from "./useOpenImageWindow";
import type { OpenImageWindowArgs } from "./useOpenImageWindow";
import { useCampaignRole } from "./useCampaignRole";
import { useIsScenario } from "./useIsScenario";
import { useDesktopWindows } from "../lib/DesktopWindowsContext";
import { createDesktopWindowsStub } from "../lib/desktopWindowsStub";
import {
  WindowChromeContext,
  type WindowChromeApi,
} from "../lib/WindowChromeContext";

vi.mock("./useCampaignRole", () => ({ useCampaignRole: vi.fn() }));
vi.mock("./useIsScenario", () => ({ useIsScenario: vi.fn() }));
vi.mock("../components/ShareImageAction", () => ({
  ShareImageAction: () => null,
}));
vi.mock("../lib/DesktopWindowsContext", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("../lib/DesktopWindowsContext")>();
  return { ...actual, useDesktopWindows: vi.fn() };
});

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(useCampaignRole).mockReturnValue({
    currentUserId: "user-1",
    members: [],
    myRole: "STORYTELLER",
    isWriter: true,
    canCreateNote: true,
    requireSheetApproval: false,
  });
  vi.mocked(useIsScenario).mockReturnValue(false);
});

describe("useOpenImageWindow", () => {
  // The window id is the picture's *slot* (`image:entity-<id>`), so opening
  // a replaced portrait swaps the content of the window already up. That must
  // be a fresh viewer, not the old one's zoom and pan over a new image.
  it("opens a replaced picture at fit, not at the previous one's zoom", async () => {
    const user = userEvent.setup();
    let content: ReactNode = null;
    let setContent: (node: ReactNode) => void = () => {};
    vi.mocked(useDesktopWindows).mockReturnValue(
      createDesktopWindowsStub({
        openWindow: (spec) => setContent(spec.render()),
      }),
    );

    let open: (args: OpenImageWindowArgs) => void = () => {};
    function Opener() {
      open = useOpenImageWindow();
      return null;
    }
    function Host() {
      const [node, setNode] = useState<ReactNode>(null);
      setContent = setNode;
      content = node;
      const api = useMemo<WindowChromeApi>(
        () => ({
          setLoading: () => {},
          setOnRefresh: () => {},
          setTitleBarAction: () => {},
          setHasUnsavedChanges: () => {},
        }),
        [],
      );
      return (
        <WindowChromeContext.Provider value={api}>
          <Opener />
          {content}
        </WindowChromeContext.Provider>
      );
    }
    render(<Host />);

    const args = { key: "entity-e1", title: "Ravenna", alt: "Ravenna" };
    act(() => open({ ...args, path: "/uploads/e1/old.png" }));
    await user.click(screen.getByRole("button", { name: "Zoom in" }));
    expect(screen.getByRole("img", { name: "Ravenna" })).toHaveStyle({
      transform: "translate(0px, 0px) scale(1.25)",
    });

    act(() => open({ ...args, path: "/uploads/e1/new.png" }));

    expect(screen.getByRole("img", { name: "Ravenna" })).toHaveStyle({
      transform: "translate(0px, 0px) scale(1)",
    });
  });
});
