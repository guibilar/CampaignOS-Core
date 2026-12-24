import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";

import { MobileTopSheet } from "./MobileTopSheet";

function renderSheet(
  overrides: Partial<Parameters<typeof MobileTopSheet>[0]> = {},
) {
  const props = {
    open: true,
    onClose: vi.fn(),
    title: "Test Sheet",
    children: <p>Sheet body</p>,
    ...overrides,
  };
  render(<MobileTopSheet {...props} />);
  return props;
}

describe("MobileTopSheet", () => {
  it("renders a labeled dialog with its body when open", () => {
    renderSheet();

    const dialog = screen.getByRole("dialog", { name: "Test Sheet" });
    expect(dialog).toHaveAttribute("data-open", "true");
    expect(screen.getByText("Sheet body")).toBeInTheDocument();
  });

  it("is hidden from the accessibility tree when closed", () => {
    renderSheet({ open: false });

    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it("closes via the close button", async () => {
    const user = userEvent.setup();
    const { onClose } = renderSheet();

    await user.click(screen.getByRole("button", { name: "Close" }));

    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("closes via the backdrop", async () => {
    const user = userEvent.setup();
    const { onClose } = renderSheet();

    const backdrop = document.querySelector('[aria-hidden="true"]');
    expect(backdrop).not.toBeNull();
    await user.click(backdrop as Element);

    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("renders header actions next to the built-in close button", () => {
    renderSheet({
      headerActions: <button type="button">Extra</button>,
    });

    expect(screen.getByRole("button", { name: "Extra" })).toBeInTheDocument();
  });

  it("ties the opener's aria-controls id to the panel", () => {
    renderSheet({ id: "sheet-under-test" });

    expect(screen.getByRole("dialog")).toHaveAttribute(
      "id",
      "sheet-under-test",
    );
  });

  it("spreads handle props on the header and grab handle", async () => {
    const user = userEvent.setup();
    const onPointerDown = vi.fn();
    renderSheet({ handleProps: { onPointerDown } });

    await user.pointer({
      keys: "[TouchA>]",
      target: screen.getByText("Test Sheet"),
    });

    expect(onPointerDown).toHaveBeenCalled();
  });
});
