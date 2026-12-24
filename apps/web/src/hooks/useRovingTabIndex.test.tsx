import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";

import { useRovingTabIndex } from "./useRovingTabIndex";
import type { RovingOrientation } from "./useRovingTabIndex";

function Toolbar({
  ids,
  orientation,
}: {
  ids: string[];
  orientation?: RovingOrientation;
}) {
  const roving = useRovingTabIndex({ ids, orientation });
  return (
    <div role="toolbar" aria-label="Items" onKeyDown={roving.handleKeyDown}>
      {ids.map((id) => (
        <button key={id} type="button" {...roving.itemProps(id)}>
          {id}
        </button>
      ))}
    </div>
  );
}

describe("useRovingTabIndex", () => {
  // The whole point: one Tab press reaches the widget, not one per item.
  it("exposes exactly one tab stop", () => {
    render(<Toolbar ids={["a", "b", "c"]} />);

    const stops = screen
      .getAllByRole("button")
      .filter((button) => button.tabIndex === 0);

    expect(stops).toHaveLength(1);
    expect(stops[0]).toHaveTextContent("a");
  });

  it("moves focus with the arrow keys and wraps around", async () => {
    const user = userEvent.setup();
    render(<Toolbar ids={["a", "b", "c"]} />);
    screen.getByText("a").focus();

    await user.keyboard("{ArrowRight}");
    expect(screen.getByText("b")).toHaveFocus();

    await user.keyboard("{ArrowRight}{ArrowRight}");
    expect(screen.getByText("a")).toHaveFocus();

    await user.keyboard("{ArrowLeft}");
    expect(screen.getByText("c")).toHaveFocus();
  });

  it("jumps to the ends with Home and End", async () => {
    const user = userEvent.setup();
    render(<Toolbar ids={["a", "b", "c"]} />);
    screen.getByText("b").focus();

    await user.keyboard("{End}");
    expect(screen.getByText("c")).toHaveFocus();

    await user.keyboard("{Home}");
    expect(screen.getByText("a")).toHaveFocus();
  });

  it("ignores the cross-axis arrows unless orientation allows them", async () => {
    const user = userEvent.setup();
    render(<Toolbar ids={["a", "b"]} />);
    screen.getByText("a").focus();

    await user.keyboard("{ArrowDown}");
    expect(screen.getByText("a")).toHaveFocus();
  });

  it("uses both axes when asked", async () => {
    const user = userEvent.setup();
    render(<Toolbar ids={["a", "b"]} orientation="both" />);
    screen.getByText("a").focus();

    await user.keyboard("{ArrowDown}");
    expect(screen.getByText("b")).toHaveFocus();
  });

  // Taskbar buttons come and go as windows open and close. If the tab stop
  // left with one of them, the whole strip would drop out of the tab order.
  it("keeps a tab stop when the focused item disappears", () => {
    const { rerender } = render(<Toolbar ids={["a", "b", "c"]} />);
    screen.getByText("b").focus();

    rerender(<Toolbar ids={["a", "c"]} />);

    const stops = screen
      .getAllByRole("button")
      .filter((button) => button.tabIndex === 0);
    expect(stops).toHaveLength(1);
  });

  it("survives an empty list", async () => {
    const user = userEvent.setup();
    render(<Toolbar ids={[]} />);

    await user.click(screen.getByRole("toolbar"));
    await user.keyboard("{ArrowRight}");

    expect(screen.getByRole("toolbar")).toBeInTheDocument();
  });
});
