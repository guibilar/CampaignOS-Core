import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";

import { WindowChromeHost } from "./WindowChromeHost";
import {
  useWindowChromeSync,
  useWindowUnsavedChanges,
} from "../lib/WindowChromeContext";

function Content({
  isLoading,
  onRefresh,
}: {
  isLoading: boolean;
  onRefresh?: () => void;
}) {
  useWindowChromeSync(isLoading, onRefresh);
  return <p>Body content</p>;
}

function DirtyContent({ hasUnsavedChanges }: { hasUnsavedChanges: boolean }) {
  useWindowUnsavedChanges(hasUnsavedChanges);
  return <p>Body content</p>;
}

describe("WindowChromeHost", () => {
  it("has no refresh button or loading overlay when content reports neither", () => {
    render(
      <WindowChromeHost title="NPCs" onClose={vi.fn()}>
        <Content isLoading={false} />
      </WindowChromeHost>,
    );

    expect(
      screen.queryByRole("button", { name: "Refresh NPCs" }),
    ).not.toBeInTheDocument();
    expect(screen.queryByRole("status")).not.toBeInTheDocument();
  });

  it("shows a loading overlay when content reports isLoading", () => {
    render(
      <WindowChromeHost title="NPCs" onClose={vi.fn()}>
        <Content isLoading />
      </WindowChromeHost>,
    );

    expect(screen.getByRole("status")).toHaveTextContent("Loading NPCs");
  });

  it("shows a refresh button that calls the content's refresh callback", async () => {
    const onRefresh = vi.fn();
    const user = userEvent.setup();
    render(
      <WindowChromeHost title="NPCs" onClose={vi.fn()}>
        <Content isLoading={false} onRefresh={onRefresh} />
      </WindowChromeHost>,
    );

    await user.click(screen.getByRole("button", { name: "Refresh NPCs" }));

    expect(onRefresh).toHaveBeenCalledTimes(1);
  });

  it("closes immediately when content has no unsaved changes", async () => {
    const onClose = vi.fn();
    const user = userEvent.setup();
    render(
      <WindowChromeHost title="NPCs" onClose={onClose}>
        <DirtyContent hasUnsavedChanges={false} />
      </WindowChromeHost>,
    );

    await user.click(screen.getByRole("button", { name: "Close NPCs" }));

    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("prompts to confirm before closing when content reports unsaved changes", async () => {
    const onClose = vi.fn();
    const user = userEvent.setup();
    render(
      <WindowChromeHost title="NPCs" onClose={onClose}>
        <DirtyContent hasUnsavedChanges />
      </WindowChromeHost>,
    );

    await user.click(screen.getByRole("button", { name: "Close NPCs" }));

    expect(onClose).not.toHaveBeenCalled();
    expect(screen.getByText("Unsaved changes")).toBeInTheDocument();
  });

  it("does not close when the confirmation is cancelled", async () => {
    const onClose = vi.fn();
    const user = userEvent.setup();
    render(
      <WindowChromeHost title="NPCs" onClose={onClose}>
        <DirtyContent hasUnsavedChanges />
      </WindowChromeHost>,
    );

    await user.click(screen.getByRole("button", { name: "Close NPCs" }));
    await user.click(screen.getByRole("button", { name: "Cancel" }));

    expect(onClose).not.toHaveBeenCalled();
    // The prompt is mounted only while it's being asked: a closed <dialog>
    // left in the DOM would be one per open window, contents and all, for
    // something at most one window shows at a time.
    expect(screen.queryByText("Unsaved changes")).not.toBeInTheDocument();
  });

  it("closes once discarding unsaved changes is confirmed", async () => {
    const onClose = vi.fn();
    const user = userEvent.setup();
    render(
      <WindowChromeHost title="NPCs" onClose={onClose}>
        <DirtyContent hasUnsavedChanges />
      </WindowChromeHost>,
    );

    await user.click(screen.getByRole("button", { name: "Close NPCs" }));
    await user.click(screen.getByRole("button", { name: "Discard & close" }));

    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("hands focus to the window's taskbar button when a kept-mounted window is minimized", () => {
    const { rerender } = render(
      <>
        <button type="button" data-task-window-id="notes">
          Notes task
        </button>
        <WindowChromeHost title="Notes" onClose={vi.fn()} windowId="notes">
          <input aria-label="Draft" />
        </WindowChromeHost>
      </>,
    );
    screen.getByLabelText("Draft").focus();

    rerender(
      <>
        <button type="button" data-task-window-id="notes">
          Notes task
        </button>
        <WindowChromeHost
          title="Notes"
          onClose={vi.fn()}
          windowId="notes"
          hidden
        >
          <input aria-label="Draft" />
        </WindowChromeHost>
      </>,
    );

    expect(screen.getByRole("button", { name: "Notes task" })).toHaveFocus();
  });
});
