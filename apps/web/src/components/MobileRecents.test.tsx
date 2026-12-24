import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";

import { MobileRecents } from "./MobileRecents";
import { useDesktopWindows } from "../lib/DesktopWindowsContext";
import { createDesktopWindowsStub } from "../lib/desktopWindowsStub";

vi.mock("../lib/DesktopWindowsContext", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("../lib/DesktopWindowsContext")>();
  return { ...actual, useDesktopWindows: vi.fn() };
});

const LAYOUT = {
  sessions: { x: 0, y: 0, width: 300, height: 200, hidden: false, z: 2 },
  timeline: {
    x: 0,
    y: 0,
    width: 300,
    height: 200,
    hidden: false,
    minimized: true,
    z: 1,
  },
  notes: { x: 0, y: 0, width: 300, height: 200, hidden: true, z: 1 },
};

function renderRecents(windows = {}, onSelect = vi.fn()) {
  vi.mocked(useDesktopWindows).mockReturnValue(
    createDesktopWindowsStub({ layout: LAYOUT, ...windows }),
  );
  render(<MobileRecents onSelect={onSelect} />);
  return { onSelect };
}

describe("MobileRecents", () => {
  it("lists open and minimized windows, but not closed ones", () => {
    renderRecents();

    // Exact/anchored names, not plain substrings — each card's close button
    // ("Close Sessions") would otherwise also match a loose /Sessions/.
    expect(
      screen.getByRole("button", { name: "Sessions" }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: /^Timeline/ }),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: /^Notes/ }),
    ).not.toBeInTheDocument();
  });

  it("restores a minimized window and hands back to the caller", async () => {
    const user = userEvent.setup();
    const restoreWindow = vi.fn();
    const { onSelect } = renderRecents({ restoreWindow });

    await user.click(screen.getByRole("button", { name: /^Timeline/ }));

    expect(restoreWindow).toHaveBeenCalledWith("timeline");
    expect(onSelect).toHaveBeenCalledTimes(1);
  });

  it("raises an open-but-not-active window instead of restoring it", async () => {
    const user = userEvent.setup();
    const bringToFront = vi.fn();
    const restoreWindow = vi.fn();
    renderRecents({ bringToFront, restoreWindow });

    await user.click(screen.getByRole("button", { name: "Sessions" }));

    expect(bringToFront).toHaveBeenCalledWith("sessions");
    expect(restoreWindow).not.toHaveBeenCalled();
  });

  it("closes a catalog window via toggle", async () => {
    const user = userEvent.setup();
    const toggle = vi.fn();
    renderRecents({ toggle });

    await user.click(screen.getByRole("button", { name: "Close Sessions" }));

    expect(toggle).toHaveBeenCalledWith("sessions");
  });

  // × is the one close on the mobile shell; Back and Home deliberately keep an
  // app with unsaved work alive, so closing one here asks first.
  it("asks before closing an app that holds unsaved work", async () => {
    const user = userEvent.setup();
    const toggle = vi.fn();
    const confirm = vi.spyOn(window, "confirm").mockReturnValueOnce(false);
    vi.mocked(useDesktopWindows).mockReturnValue(
      createDesktopWindowsStub({ layout: LAYOUT, toggle }),
    );
    render(
      <MobileRecents onSelect={vi.fn()} unsavedIds={new Set(["sessions"])} />,
    );

    try {
      await user.click(screen.getByRole("button", { name: "Close Sessions" }));
      expect(confirm).toHaveBeenCalledWith(
        "Close Sessions? Unsaved changes will be lost.",
      );
      expect(toggle).not.toHaveBeenCalled();

      confirm.mockReturnValueOnce(true);
      await user.click(screen.getByRole("button", { name: "Close Sessions" }));
      expect(toggle).toHaveBeenCalledWith("sessions");
    } finally {
      confirm.mockRestore();
    }
  });

  it("closes without asking when the app has nothing unsaved", async () => {
    const user = userEvent.setup();
    const confirm = vi.spyOn(window, "confirm");
    renderRecents({ toggle: vi.fn() });

    try {
      await user.click(screen.getByRole("button", { name: "Close Sessions" }));
      expect(confirm).not.toHaveBeenCalled();
    } finally {
      confirm.mockRestore();
    }
  });

  it("shows an empty state when nothing is open", () => {
    vi.mocked(useDesktopWindows).mockReturnValue(
      createDesktopWindowsStub({
        layout: { sessions: { ...LAYOUT.sessions, hidden: true } },
      }),
    );
    render(<MobileRecents onSelect={vi.fn()} />);

    expect(screen.getByText("No apps open.")).toBeInTheDocument();
  });
});
