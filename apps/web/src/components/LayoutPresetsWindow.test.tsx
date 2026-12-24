import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";

import { LayoutPresetsWindow } from "./LayoutPresetsWindow";
import { createDesktopWindowsStub } from "../lib/desktopWindowsStub";
import { DesktopWindowsContext } from "../lib/DesktopWindowsContext";
import type { DesktopWindowsApi } from "../lib/DesktopWindowsContext";
import { MAX_LAYOUT_PRESETS } from "../hooks/useDesktopLayout";
import type { LayoutMap } from "../hooks/useDesktopLayout";

const LAYOUT: LayoutMap = {
  notes: { x: 1, y: 2, width: 300, height: 200, hidden: false, z: 1 },
};

function renderWindow(overrides: Partial<DesktopWindowsApi> = {}) {
  const onClose = vi.fn();
  const windows = createDesktopWindowsStub(overrides);
  render(
    <DesktopWindowsContext.Provider value={windows}>
      <LayoutPresetsWindow onClose={onClose} />
    </DesktopWindowsContext.Provider>,
  );
  return { onClose };
}

describe("LayoutPresetsWindow", () => {
  it("saves the current layout under a new name", async () => {
    const user = userEvent.setup();
    const savePreset = vi.fn();
    renderWindow({ savePreset });

    await user.type(
      screen.getByLabelText("Save the current layout as"),
      "Combat night",
    );
    await user.click(screen.getByRole("button", { name: "Save" }));

    expect(savePreset).toHaveBeenCalledWith("Combat night");
  });

  it("refuses to save an unnamed layout", async () => {
    const user = userEvent.setup();
    const savePreset = vi.fn();
    renderWindow({ savePreset });

    await user.click(screen.getByRole("button", { name: "Save" }));

    expect(savePreset).not.toHaveBeenCalled();
    expect(screen.getByText("Give the layout a name.")).toBeInTheDocument();
  });

  // The window.prompt this replaced overwrote a same-named preset silently.
  it("asks before overwriting an existing name", async () => {
    const user = userEvent.setup();
    const savePreset = vi.fn();
    renderWindow({ savePreset, presets: { "Combat night": LAYOUT } });

    await user.type(
      screen.getByLabelText("Save the current layout as"),
      "Combat night",
    );
    await user.click(screen.getByRole("button", { name: "Save" }));

    expect(savePreset).not.toHaveBeenCalled();

    await user.click(screen.getByRole("button", { name: "Replace" }));

    expect(savePreset).toHaveBeenCalledWith("Combat night");
  });

  it("leaves the existing layout alone when the overwrite is cancelled", async () => {
    const user = userEvent.setup();
    const savePreset = vi.fn();
    renderWindow({ savePreset, presets: { "Combat night": LAYOUT } });

    await user.type(
      screen.getByLabelText("Save the current layout as"),
      "Combat night",
    );
    await user.click(screen.getByRole("button", { name: "Save" }));
    await user.click(screen.getByRole("button", { name: "Cancel" }));

    expect(savePreset).not.toHaveBeenCalled();
    expect(screen.queryByRole("button", { name: "Replace" })).toBeNull();
  });

  it("applies a layout and closes", async () => {
    const user = userEvent.setup();
    const applyPreset = vi.fn();
    const { onClose } = renderWindow({
      applyPreset,
      presets: { "Combat night": LAYOUT },
    });

    await user.click(screen.getByRole("button", { name: "Combat night" }));

    expect(applyPreset).toHaveBeenCalledWith("Combat night");
    expect(onClose).toHaveBeenCalled();
  });

  it("renames a layout", async () => {
    const user = userEvent.setup();
    const renamePreset = vi.fn();
    renderWindow({ renamePreset, presets: { "Combat night": LAYOUT } });

    await user.click(
      screen.getByRole("button", { name: "Rename Combat night" }),
    );
    const field = screen.getByLabelText("Rename Combat night");
    await user.clear(field);
    await user.type(field, "Boss fight{Enter}");

    expect(renamePreset).toHaveBeenCalledWith("Combat night", "Boss fight");
  });

  it("refuses a rename that collides with another layout", async () => {
    const user = userEvent.setup();
    const renamePreset = vi.fn();
    renderWindow({
      renamePreset,
      presets: { "Combat night": LAYOUT, Downtime: LAYOUT },
    });

    await user.click(
      screen.getByRole("button", { name: "Rename Combat night" }),
    );
    const field = screen.getByLabelText("Rename Combat night");
    await user.clear(field);
    await user.type(field, "Downtime{Enter}");

    expect(renamePreset).not.toHaveBeenCalled();
    expect(screen.getByText(/already a layout called/)).toBeInTheDocument();
  });

  it("deletes a layout", async () => {
    const user = userEvent.setup();
    const deletePreset = vi.fn();
    renderWindow({ deletePreset, presets: { "Combat night": LAYOUT } });

    await user.click(
      screen.getByRole("button", { name: "Delete Combat night" }),
    );

    expect(deletePreset).toHaveBeenCalledWith("Combat night");
  });

  it("says so when there is nothing saved", () => {
    renderWindow();

    expect(screen.getByText("No saved layouts yet.")).toBeInTheDocument();
  });

  it("refuses a new name once the server's cap is reached, but still offers a replace", async () => {
    const user = userEvent.setup();
    const savePreset = vi.fn();
    const presets = Object.fromEntries(
      Array.from({ length: MAX_LAYOUT_PRESETS }, (_, index) => [
        `L${index}`,
        LAYOUT,
      ]),
    );
    renderWindow({ savePreset, presets });

    expect(
      screen.getByText(/You can keep up to 20 saved layouts/),
    ).toBeInTheDocument();
    await user.type(screen.getByLabelText("Save the current layout as"), "New");
    await user.click(screen.getByRole("button", { name: "Save" }));
    expect(savePreset).not.toHaveBeenCalled();
    expect(screen.getByRole("alert")).toHaveTextContent(/up to 20/);

    await user.clear(screen.getByLabelText("Save the current layout as"));
    await user.type(screen.getByLabelText("Save the current layout as"), "L3");
    await user.click(screen.getByRole("button", { name: "Save" }));
    await user.click(screen.getByRole("button", { name: "Replace" }));
    expect(savePreset).toHaveBeenCalledWith("L3");
  });
});
