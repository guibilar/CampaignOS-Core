import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";

import { RollSessionPicker } from "./RollSessionPicker";

const LIVE = [
  { id: "s2", sessionNumber: 2, status: "IN_PROGRESS", visibility: "PRIVATE" },
  { id: "s1", sessionNumber: 1, status: "IN_PROGRESS" },
];

describe("RollSessionPicker", () => {
  // It sits inside flex columns (the Dice Rolls window's body). It used to
  // borrow the composer's field class, whose narrow-width `flex: 1 1 100%`
  // stretched it down the column and collapsed the roll feed to nothing —
  // so it carries a layout class of its own.
  it("lays itself out with its own class, not a borrowed composer field's", () => {
    render(
      <RollSessionPicker
        id="picker"
        liveSessions={LIVE}
        chosenSessionId={null}
        onChoose={vi.fn()}
      />,
    );
    const picker = screen.getByTestId("roll-session-picker");
    expect(picker.className).toMatch(/picker/);
    expect(picker.className).not.toMatch(/characterField/);
  });

  it("asks for a choice until one is made, and marks a private session", async () => {
    const user = userEvent.setup();
    const onChoose = vi.fn();
    render(
      <RollSessionPicker
        id="picker"
        liveSessions={LIVE}
        chosenSessionId={null}
        onChoose={onChoose}
        hint="Pick one."
      />,
    );
    expect(screen.getByText("Pick one.")).toBeInTheDocument();
    await user.click(screen.getByRole("combobox", { name: "Session" }));
    expect(
      screen.getByRole("option", { name: "Choose a session…" }),
    ).toBeInTheDocument();
    await user.click(
      screen.getByRole("option", { name: "Session #2 (private)" }),
    );
    expect(onChoose).toHaveBeenCalledWith("s2");
  });
});
