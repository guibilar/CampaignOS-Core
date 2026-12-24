import { render, screen, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { ShortcutsWindow } from "./ShortcutsWindow";
import { SHORTCUTS, shortcutKeys } from "../lib/shortcuts";

describe("ShortcutsWindow", () => {
  it("lists every declared shortcut", () => {
    render(<ShortcutsWindow />);

    for (const shortcut of SHORTCUTS) {
      expect(screen.getByText(shortcut.label)).toBeInTheDocument();
    }
  });

  it("prints each shortcut's keys next to its label", () => {
    render(<ShortcutsWindow />);

    const row = screen.getByText("Minimize the window").closest("li")!;
    for (const key of shortcutKeys(
      SHORTCUTS.find((s) => s.id === "minimize")!,
    )) {
      expect(within(row).getByText(key)).toBeInTheDocument();
    }
  });

  it("groups them under headings", () => {
    render(<ShortcutsWindow />);

    expect(
      screen.getByRole("heading", { name: "Windows" }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("heading", { name: "Navigation" }),
    ).toBeInTheDocument();
  });

  // A screen reader reading the raw <kbd> runs would announce "Alt Left
  // arrow" as unrelated words, so the readable form is on the wrapper.
  it("gives the key run a spoken label", () => {
    render(<ShortcutsWindow />);

    const row = screen
      .getByText("Snap the window to the left half")
      .closest("li")!;
    expect(within(row).getByLabelText(/plus/)).toBeInTheDocument();
  });

  it("includes the command palette, which lives outside the window hook", () => {
    render(<ShortcutsWindow />);

    expect(screen.getByText("Open the command palette")).toBeInTheDocument();
  });
});
