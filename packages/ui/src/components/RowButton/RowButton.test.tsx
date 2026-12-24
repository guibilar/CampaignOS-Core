import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { createRef } from "react";
import { describe, expect, it, vi } from "vitest";

import { RowButton } from "./RowButton";

describe("RowButton", () => {
  it("renders as a button so it is tabbable", () => {
    render(<RowButton>Goblin camp</RowButton>);

    expect(
      screen.getByRole("button", { name: "Goblin camp" }),
    ).toBeInTheDocument();
  });

  it("defaults to type=button so it can't submit a surrounding form", () => {
    render(<RowButton>Goblin camp</RowButton>);

    expect(screen.getByRole("button")).toHaveAttribute("type", "button");
  });

  it("fires on Enter as well as click", async () => {
    const user = userEvent.setup();
    const onClick = vi.fn();
    render(<RowButton onClick={onClick}>Goblin camp</RowButton>);

    await user.click(screen.getByRole("button"));
    // The click leaves it focused, so this exercises the keyboard path a
    // div-with-onClick wouldn't have.
    await user.keyboard("{Enter}");

    expect(onClick).toHaveBeenCalledTimes(2);
  });

  it("stays inert when disabled", async () => {
    const user = userEvent.setup();
    const onClick = vi.fn();
    render(
      <RowButton onClick={onClick} disabled>
        Unknown
      </RowButton>,
    );

    await user.click(screen.getByRole("button"));

    expect(onClick).not.toHaveBeenCalled();
  });

  it("forwards a ref to the underlying button", () => {
    const ref = createRef<HTMLButtonElement>();
    render(<RowButton ref={ref}>Goblin camp</RowButton>);

    expect(ref.current).toBeInstanceOf(HTMLButtonElement);
  });
});
