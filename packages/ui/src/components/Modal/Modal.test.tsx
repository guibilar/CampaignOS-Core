import { fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";

import { Modal } from "./Modal";

describe("Modal", () => {
  it("renders its content and opens the dialog when open", () => {
    render(
      <Modal open onClose={vi.fn()}>
        <p>Modal content</p>
      </Modal>,
    );

    const dialog = screen.getByText("Modal content").closest("dialog");
    expect(dialog).toBeInTheDocument();
    expect(dialog).toHaveAttribute("open");
  });

  it("takes its accessible name from the heading it is labelled by", () => {
    render(
      <Modal open onClose={vi.fn()} labelledBy="modal-title">
        <h2 id="modal-title">New campaign</h2>
      </Modal>,
    );

    expect(
      screen.getByRole("dialog", { name: "New campaign" }),
    ).toBeInTheDocument();
  });

  it("does not open the dialog when closed", () => {
    render(
      <Modal open={false} onClose={vi.fn()}>
        <p>Modal content</p>
      </Modal>,
    );

    const dialog = screen.getByText("Modal content").closest("dialog");
    expect(dialog).not.toHaveAttribute("open");
  });

  it("calls onClose when a click lands on the dialog backdrop", async () => {
    const onClose = vi.fn();
    const user = userEvent.setup();
    render(
      <Modal open onClose={onClose}>
        <p>Modal content</p>
      </Modal>,
    );

    const dialog = screen.getByText("Modal content").closest("dialog")!;
    await user.click(dialog);

    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("does not call onClose for a drag that only ends on the backdrop", () => {
    const onClose = vi.fn();
    render(
      <Modal open onClose={onClose}>
        <p>Modal content</p>
      </Modal>,
    );
    const content = screen.getByText("Modal content");
    const dialog = content.closest("dialog")!;

    // Pressed inside (panning the cropper, selecting text), released over the
    // backdrop: the browser dispatches the click to the dialog itself.
    fireEvent.mouseDown(content);
    fireEvent.click(dialog);

    expect(onClose).not.toHaveBeenCalled();
  });

  it("does not call onClose when clicking inside the content", async () => {
    const onClose = vi.fn();
    const user = userEvent.setup();
    render(
      <Modal open onClose={onClose}>
        <p>Modal content</p>
      </Modal>,
    );

    await user.click(screen.getByText("Modal content"));

    expect(onClose).not.toHaveBeenCalled();
  });

  it("calls onClose when the dialog is cancelled (Escape)", () => {
    const onClose = vi.fn();
    render(
      <Modal open onClose={onClose}>
        <p>Modal content</p>
      </Modal>,
    );

    const dialog = screen.getByText("Modal content").closest("dialog")!;
    fireEvent(dialog, new Event("cancel", { cancelable: true }));

    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("closes on Escape without letting the key reach an enclosing window", async () => {
    const onClose = vi.fn();
    const onWindowKeyDown = vi.fn();
    const user = userEvent.setup();
    render(
      <div onKeyDown={onWindowKeyDown}>
        <Modal open onClose={onClose}>
          <button type="button">Inside</button>
        </Modal>
      </div>,
    );

    screen.getByRole("button", { name: "Inside" }).focus();
    await user.keyboard("{Escape}");

    expect(onClose).toHaveBeenCalledTimes(1);
    expect(onWindowKeyDown).not.toHaveBeenCalled();
  });

  it("fires onClose once on Escape even when the native close event follows", () => {
    const onClose = vi.fn();
    render(
      <Modal open onClose={onClose}>
        <p>Modal content</p>
      </Modal>,
    );

    const dialog = screen.getByText("Modal content").closest("dialog")!;
    const cancel = new Event("cancel", { cancelable: true });
    fireEvent(dialog, cancel);
    // A real browser closes the dialog after an uncancelled `cancel`.
    if (!cancel.defaultPrevented) {
      fireEvent(dialog, new Event("close"));
    }

    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("does not call onClose when the parent closes it", () => {
    const onClose = vi.fn();
    const { rerender } = render(
      <Modal open onClose={onClose}>
        <p>Modal content</p>
      </Modal>,
    );
    const dialog = screen.getByText("Modal content").closest("dialog")!;

    rerender(
      <Modal open={false} onClose={onClose}>
        <p>Modal content</p>
      </Modal>,
    );
    // Native close() dispatches "close" asynchronously in browsers.
    fireEvent(dialog, new Event("close"));

    expect(onClose).not.toHaveBeenCalled();
  });

  it("closes the dialog when it is unmounted while open, so focus is restored", () => {
    const close = vi.fn(function (this: HTMLDialogElement) {
      this.removeAttribute("open");
    });
    const original = HTMLDialogElement.prototype.close;
    HTMLDialogElement.prototype.close = close;
    try {
      const { unmount } = render(
        <Modal open onClose={vi.fn()}>
          <p>Modal content</p>
        </Modal>,
      );
      unmount();
      expect(close).toHaveBeenCalledTimes(1);
    } finally {
      HTMLDialogElement.prototype.close = original;
    }
  });

  it("ignores Escape that only ends an IME composition", () => {
    const onClose = vi.fn();
    render(
      <Modal open onClose={onClose}>
        <input aria-label="field" />
      </Modal>,
    );
    fireEvent.keyDown(screen.getByLabelText("field"), {
      key: "Escape",
      isComposing: true,
    });
    expect(onClose).not.toHaveBeenCalled();
  });
});
