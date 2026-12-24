import { useMemo, useState } from "react";
import type { ReactNode } from "react";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { ImageWindow } from "./ImageWindow";
import type { ImageWindowShare } from "./ImageWindow";
import { useCampaignRole } from "../hooks/useCampaignRole";
import { useIsScenario } from "../hooks/useIsScenario";
import {
  WindowChromeContext,
  type WindowChromeApi,
} from "../lib/WindowChromeContext";

vi.mock("../hooks/useCampaignRole", () => ({ useCampaignRole: vi.fn() }));
vi.mock("../hooks/useIsScenario", () => ({ useIsScenario: vi.fn() }));
// The action itself has its own test file; here it only needs to be
// identifiable in the titlebar.
vi.mock("./ShareImageAction", () => ({
  ShareImageAction: () => <div>share-image-action</div>,
}));

const SHARE: ImageWindowShare = {
  campaignId: "camp-1",
  imagePath: "/uploads/e-1/portrait.png",
  idPrefix: "test",
};

function setupRole({ isWriter = true, isScenario = false } = {}) {
  vi.mocked(useCampaignRole).mockReturnValue({
    currentUserId: "user-1",
    members: [],
    myRole: isWriter ? "STORYTELLER" : "PLAYER",
    isWriter,
    canCreateNote: true,
    requireSheetApproval: false,
  });
  vi.mocked(useIsScenario).mockReturnValue(isScenario);
}

function renderWindow(share?: ImageWindowShare) {
  const element = (
    <ImageWindow
      imageUrl="http://api.test/x.png"
      alt="Ravenna portrait"
      share={share}
    />
  );

  function Harness({ children }: { children: ReactNode }) {
    const [titleBarAction, setTitleBarAction] = useState<ReactNode>(null);
    // Memoized for the same reason WindowChromeHost memoizes its own
    // chromeApi: a fresh object every render would re-render every consumer.
    const api = useMemo<WindowChromeApi>(
      () => ({
        setLoading: () => {},
        setOnRefresh: () => {},
        setTitleBarAction,
        setHasUnsavedChanges: () => {},
      }),
      [],
    );
    return (
      <WindowChromeContext.Provider value={api}>
        <div>{titleBarAction}</div>
        {children}
      </WindowChromeContext.Provider>
    );
  }

  render(<Harness>{element}</Harness>);
}

beforeEach(() => {
  vi.clearAllMocks();
});

describe("ImageWindow", () => {
  it("renders the image", () => {
    setupRole();
    renderWindow(SHARE);

    expect(
      screen.getByRole("img", { name: "Ravenna portrait" }),
    ).toHaveAttribute("src", "http://api.test/x.png");
  });

  // The gesture side of zooming (wheel, drag, pinch, keys) is
  // useImageZoom.test.tsx's; what this file owns is that the window puts
  // clickable controls on it and reports where they got to.
  it("opens at fit, with nothing to zoom out of yet", () => {
    setupRole();
    renderWindow(SHARE);

    expect(screen.getByRole("img", { name: "Ravenna portrait" })).toHaveStyle({
      transform: "translate(0px, 0px) scale(1)",
    });
    expect(screen.getByRole("button", { name: /zoom 100%/i })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Zoom out" })).toBeDisabled();
  });

  it("magnifies on the zoom-in button and reports the level", async () => {
    const user = userEvent.setup();
    setupRole();
    renderWindow(SHARE);

    await user.click(screen.getByRole("button", { name: "Zoom in" }));

    expect(screen.getByRole("img", { name: "Ravenna portrait" })).toHaveStyle({
      transform: "translate(0px, 0px) scale(1.25)",
    });
    expect(screen.getByRole("button", { name: /zoom 125%/i })).toBeEnabled();
    expect(screen.getByRole("button", { name: "Zoom out" })).toBeEnabled();
  });

  it("returns to fit from the level readout", async () => {
    const user = userEvent.setup();
    setupRole();
    renderWindow(SHARE);

    await user.click(screen.getByRole("button", { name: "Zoom in" }));
    await user.click(screen.getByRole("button", { name: "Zoom in" }));
    await user.click(screen.getByRole("button", { name: /zoom 156%/i }));

    expect(screen.getByRole("img", { name: "Ravenna portrait" })).toHaveStyle({
      transform: "translate(0px, 0px) scale(1)",
    });
  });

  // A player looking at a pushed image gets the zoom too — it is part of
  // looking at a picture, not part of owning it.
  it("zooms without a share, for the recipient of a push", async () => {
    const user = userEvent.setup();
    setupRole({ isWriter: false });
    renderWindow(undefined);

    await user.click(screen.getByRole("button", { name: "Zoom in" }));

    expect(screen.getByRole("img", { name: "Ravenna portrait" })).toHaveStyle({
      transform: "translate(0px, 0px) scale(1.25)",
    });
  });

  it("offers the share action to a Storyteller", () => {
    setupRole({ isWriter: true });
    renderWindow(SHARE);

    expect(screen.getByText("share-image-action")).toBeInTheDocument();
  });

  it("does not offer it to a Player", () => {
    setupRole({ isWriter: false });
    renderWindow(SHARE);

    expect(screen.queryByText("share-image-action")).not.toBeInTheDocument();
  });

  it("does not offer it in a scenario workspace, which has no players", () => {
    setupRole({ isWriter: true, isScenario: true });
    renderWindow(SHARE);

    expect(screen.queryByText("share-image-action")).not.toBeInTheDocument();
  });

  // A window opened *by* a share carries no `share`: the recipient holds a
  // signed URL rather than a stored path, so there is nothing to re-broadcast.
  it("offers nothing, and asks the server nothing, without a share", () => {
    setupRole({ isWriter: true });
    renderWindow(undefined);

    expect(screen.queryByText("share-image-action")).not.toBeInTheDocument();
    expect(useCampaignRole).toHaveBeenCalledWith("", { pause: true });
    expect(useIsScenario).toHaveBeenCalledWith(undefined);
  });
});
