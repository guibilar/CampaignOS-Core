import type { FormEvent } from "react";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";

import { Modal } from "../Modal/Modal";
import { OverflowMenu } from "../OverflowMenu/OverflowMenu";
import { OverflowMenuItem } from "../OverflowMenu/OverflowMenuItem";
import { Window } from "./Window";

describe("Window", () => {
  it("renders the title and children", () => {
    render(
      <Window title="NPCs" onClose={vi.fn()}>
        <p>Body content</p>
      </Window>,
    );

    expect(screen.getByText("NPCs")).toBeInTheDocument();
    expect(screen.getByText("Body content")).toBeInTheDocument();
  });

  // Without a role and a name the window reaches a screen reader as an
  // unlabeled generic container — the title is on screen but nothing connects
  // it to the thing it names.
  it("exposes itself as a named, non-modal dialog", () => {
    render(
      <Window title="NPCs" onClose={vi.fn()}>
        <p>Body content</p>
      </Window>,
    );

    const dialog = screen.getByRole("dialog", { name: "NPCs" });
    expect(dialog).toHaveAttribute("aria-modal", "false");
  });

  // Several windows are open at once, and each generates its own title id.
  it("gives each window its own label association", () => {
    render(
      <>
        <Window title="NPCs" onClose={vi.fn()}>
          <p>One</p>
        </Window>
        <Window title="Maps" onClose={vi.fn()}>
          <p>Two</p>
        </Window>
      </>,
    );

    expect(screen.getByRole("dialog", { name: "NPCs" })).toBeInTheDocument();
    expect(screen.getByRole("dialog", { name: "Maps" })).toBeInTheDocument();
  });

  // It's a div with no role and no tabIndex: unreachable from the keyboard,
  // so a label on it announced a control that can't be operated.
  it("keeps the pointer-only resize handle out of the a11y tree", () => {
    render(
      <Window title="NPCs" onClose={vi.fn()}>
        <p>Body content</p>
      </Window>,
    );

    expect(
      screen.queryByLabelText("Resize NPCs", { selector: "*" }),
    ).toBeNull();
    expect(document.querySelector("[data-resize-handle]")).toHaveAttribute(
      "aria-hidden",
      "true",
    );
  });

  it("calls onClose when the close button is clicked", async () => {
    const onClose = vi.fn();
    const user = userEvent.setup();
    render(
      <Window title="NPCs" onClose={onClose}>
        <p>Body content</p>
      </Window>,
    );

    await user.click(screen.getByRole("button", { name: "Close NPCs" }));

    expect(onClose).toHaveBeenCalledTimes(1);
  });

  // The window-manager controls are opt-in: a Window used outside one (a
  // story, a standalone panel) keeps the close-only title bar.
  it("renders no minimize or maximize control without their handlers", () => {
    render(
      <Window title="NPCs" onClose={vi.fn()}>
        <p>Body content</p>
      </Window>,
    );

    expect(
      screen.queryByRole("button", { name: /minimize/i }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: /maximize/i }),
    ).not.toBeInTheDocument();
  });

  it("calls onMinimize when the minimize control is clicked", async () => {
    const onMinimize = vi.fn();
    const user = userEvent.setup();
    render(
      <Window title="NPCs" onClose={vi.fn()} onMinimize={onMinimize}>
        <p>Body content</p>
      </Window>,
    );

    await user.click(screen.getByRole("button", { name: "Minimize NPCs" }));

    expect(onMinimize).toHaveBeenCalledTimes(1);
  });

  it("labels the maximize control as restore once maximized", async () => {
    const onMaximize = vi.fn();
    const user = userEvent.setup();
    render(
      <Window
        title="NPCs"
        onClose={vi.fn()}
        onMaximize={onMaximize}
        isMaximized
      >
        <p>Body content</p>
      </Window>,
    );

    await user.click(screen.getByRole("button", { name: "Restore NPCs" }));

    expect(onMaximize).toHaveBeenCalledTimes(1);
  });

  it("calls onTitleBarDoubleClick when the title bar is double-clicked", async () => {
    const onTitleBarDoubleClick = vi.fn();
    const user = userEvent.setup();
    render(
      <Window
        title="NPCs"
        onClose={vi.fn()}
        onTitleBarDoubleClick={onTitleBarDoubleClick}
      >
        <p>Body content</p>
      </Window>,
    );

    await user.dblClick(screen.getByText("NPCs"));

    expect(onTitleBarDoubleClick).toHaveBeenCalledTimes(1);
  });

  it("forwards pointer down on the title bar for drag handling", () => {
    const onTitleBarPointerDown = vi.fn();
    render(
      <Window
        title="NPCs"
        onClose={vi.fn()}
        onTitleBarPointerDown={onTitleBarPointerDown}
      >
        <p>Body content</p>
      </Window>,
    );

    const titleBar = screen.getByText("NPCs").closest("div")!;
    titleBar.dispatchEvent(
      new Event("pointerdown", { bubbles: true, cancelable: true }),
    );

    expect(onTitleBarPointerDown).toHaveBeenCalledTimes(1);
  });

  it("forwards pointer down on the resize handle for resize handling", () => {
    const onResizeHandlePointerDown = vi.fn();
    render(
      <Window
        title="NPCs"
        onClose={vi.fn()}
        onResizeHandlePointerDown={onResizeHandlePointerDown}
      >
        <p>Body content</p>
      </Window>,
    );

    const handle = document.querySelector(
      "[data-resize-handle]",
    ) as HTMLElement;
    handle.dispatchEvent(
      new Event("pointerdown", { bubbles: true, cancelable: true }),
    );

    expect(onResizeHandlePointerDown).toHaveBeenCalledTimes(1);
  });

  it("applies inline style for position/size", () => {
    render(
      <Window
        title="NPCs"
        onClose={vi.fn()}
        style={{ left: 28, top: 24, width: 310, height: 280 }}
      >
        <p>Body content</p>
      </Window>,
    );

    const windowEl = screen
      .getByText("Body content")
      .closest("div[style]") as HTMLElement;
    expect(windowEl.style.left).toBe("28px");
    expect(windowEl.style.width).toBe("310px");
  });

  it("does not render a refresh button when onRefresh is omitted", () => {
    render(
      <Window title="NPCs" onClose={vi.fn()}>
        <p>Body content</p>
      </Window>,
    );

    expect(
      screen.queryByRole("button", { name: "Refresh NPCs" }),
    ).not.toBeInTheDocument();
  });

  it("calls onRefresh when the refresh button is clicked", async () => {
    const onRefresh = vi.fn();
    const user = userEvent.setup();
    render(
      <Window title="NPCs" onClose={vi.fn()} onRefresh={onRefresh}>
        <p>Body content</p>
      </Window>,
    );

    await user.click(screen.getByRole("button", { name: "Refresh NPCs" }));

    expect(onRefresh).toHaveBeenCalledTimes(1);
  });

  it("marks the refresh button unavailable while loading, without dropping its focus", async () => {
    const user = userEvent.setup();
    const onRefresh = vi.fn();
    const { rerender } = render(
      <Window title="NPCs" onClose={vi.fn()} onRefresh={onRefresh}>
        <p>Body content</p>
      </Window>,
    );
    const button = screen.getByRole("button", { name: "Refresh NPCs" });
    button.focus();

    rerender(
      <Window title="NPCs" onClose={vi.fn()} onRefresh={onRefresh} isLoading>
        <p>Body content</p>
      </Window>,
    );

    // A disabled button would lose focus to <body>, outside the window.
    expect(button).not.toBeDisabled();
    expect(button).toHaveAttribute("aria-disabled", "true");
    expect(button).toHaveFocus();
    await user.click(button);
    expect(onRefresh).not.toHaveBeenCalled();
  });

  it("swallows keyboard activation and form submits while loading, but not typing", async () => {
    const user = userEvent.setup();
    const onSave = vi.fn();
    const onSubmit = vi.fn((event: FormEvent) => event.preventDefault());
    const onClose = vi.fn();
    const { rerender } = render(
      <Window title="Form" onClose={onClose}>
        <form onSubmit={onSubmit}>
          <input aria-label="Name" />
          <button type="button" onClick={onSave}>
            Save
          </button>
        </form>
      </Window>,
    );
    const field = screen.getByLabelText("Name");
    const save = screen.getByRole("button", { name: "Save" });

    rerender(
      <Window title="Form" onClose={onClose} isLoading>
        <form onSubmit={onSubmit}>
          <input aria-label="Name" />
          <button type="button" onClick={onSave}>
            Save
          </button>
        </form>
      </Window>,
    );

    save.focus();
    await user.keyboard("{Enter}");
    await user.keyboard(" ");
    expect(onSave).not.toHaveBeenCalled();

    field.focus();
    await user.keyboard("abc{Enter}");
    expect(field).toHaveValue("abc");
    expect(field).toHaveFocus();
    expect(onSubmit).not.toHaveBeenCalled();

    await user.keyboard("{Escape}");
    expect(onClose).toHaveBeenCalled();

    rerender(
      <Window title="Form" onClose={onClose}>
        <form onSubmit={onSubmit}>
          <input aria-label="Name" />
          <button type="button" onClick={onSave}>
            Save
          </button>
        </form>
      </Window>,
    );
    save.focus();
    await user.keyboard("{Enter}");
    expect(onSave).toHaveBeenCalledTimes(1);
  });

  // The guard swallowed Enter before a field's own handler saw it (a
  // combobox picking its suggestion) and every key in a confirm dialog
  // opened over the window, stranding the reader in it.
  it("leaves keys inside fields and nested dialogs alone while loading", async () => {
    const user = userEvent.setup();
    const onFieldEnter = vi.fn();
    const onConfirm = vi.fn();
    render(
      <Window title="Form" onClose={vi.fn()} isLoading>
        <input
          aria-label="Suggest"
          role="combobox"
          aria-expanded={false}
          aria-controls="suggestions"
          onKeyDown={(event) => {
            if (event.key === "Enter") onFieldEnter();
          }}
        />
        <div role="dialog" aria-label="Confirm">
          <button type="button" onClick={onConfirm}>
            Delete
          </button>
        </div>
      </Window>,
    );

    screen.getByRole("combobox", { name: "Suggest" }).focus();
    await user.keyboard("{Enter}");
    expect(onFieldEnter).toHaveBeenCalledTimes(1);

    screen.getByRole("button", { name: "Delete" }).focus();
    await user.keyboard("{Enter}");
    expect(onConfirm).toHaveBeenCalledTimes(1);
  });

  // The submit guard used to cancel every submit under the window, so an
  // invite form in a Modal opened over a refetching window silently dropped
  // "Send invite" — though the keyboard guard already exempted the dialog.
  it("lets a form inside a nested dialog submit while loading", async () => {
    const user = userEvent.setup();
    const onSubmit = vi.fn((event: FormEvent) => event.preventDefault());
    render(
      <Window title="Members" onClose={vi.fn()} isLoading>
        <Modal open onClose={vi.fn()}>
          <form onSubmit={onSubmit}>
            <button type="submit">Send invite</button>
          </form>
        </Modal>
      </Window>,
    );

    await user.click(screen.getByRole("button", { name: "Send invite" }));
    expect(onSubmit).toHaveBeenCalledTimes(1);
  });

  // The menu panel is portaled to <body> but stays a React child, so its
  // keydowns reach the window's capture guard; a mouse click on an item
  // worked while loading and Enter did not.
  it("leaves keyboard activation inside a portaled menu alone while loading", async () => {
    const user = userEvent.setup();
    const onPick = vi.fn();
    const content = (
      <OverflowMenu label="More">
        {(close) => (
          <OverflowMenuItem
            onClick={() => {
              close();
              onPick();
            }}
          >
            Do it
          </OverflowMenuItem>
        )}
      </OverflowMenu>
    );
    const { rerender } = render(
      <Window title="Maps" onClose={vi.fn()}>
        {content}
      </Window>,
    );
    await user.click(screen.getByRole("button", { name: "More" }));
    rerender(
      <Window title="Maps" onClose={vi.fn()} isLoading>
        {content}
      </Window>,
    );

    screen.getByRole("menuitem", { name: "Do it" }).focus();
    await user.keyboard("{Enter}");
    expect(onPick).toHaveBeenCalledTimes(1);
  });

  it("does not render a loading overlay by default", () => {
    render(
      <Window title="NPCs" onClose={vi.fn()}>
        <p>Body content</p>
      </Window>,
    );

    expect(screen.queryByRole("status")).not.toBeInTheDocument();
  });

  it("renders a blocking loading overlay when isLoading is true", () => {
    render(
      <Window title="NPCs" onClose={vi.fn()} isLoading>
        <p>Body content</p>
      </Window>,
    );

    expect(screen.getByRole("status")).toHaveTextContent("Loading NPCs");
  });

  it("moves focus to the first focusable body element on mount", () => {
    render(
      <Window title="NPCs" onClose={vi.fn()}>
        <button type="button">First field</button>
      </Window>,
    );

    expect(screen.getByRole("button", { name: "First field" })).toHaveFocus();
  });

  it("falls back to focusing the close button when there's no focusable body content", () => {
    render(
      <Window title="NPCs" onClose={vi.fn()}>
        <p>Body content</p>
      </Window>,
    );

    expect(screen.getByRole("button", { name: "Close NPCs" })).toHaveFocus();
  });

  it("calls onClose when Escape is pressed", async () => {
    const onClose = vi.fn();
    const user = userEvent.setup();
    render(
      <Window title="NPCs" onClose={onClose}>
        <button type="button">First field</button>
      </Window>,
    );

    await user.keyboard("{Escape}");

    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("wraps Tab from the close button back to the first body field", async () => {
    const user = userEvent.setup();
    render(
      <Window title="NPCs" onClose={vi.fn()}>
        <button type="button">First field</button>
      </Window>,
    );

    screen.getByRole("button", { name: "Close NPCs" }).focus();
    await user.tab();

    expect(screen.getByRole("button", { name: "First field" })).toHaveFocus();
  });

  it("restores focus to whatever had it before the window mounted, on unmount", () => {
    function Wrapper({ mounted }: { mounted: boolean }) {
      return (
        <div>
          <button type="button">Opener</button>
          {mounted ? (
            <Window title="NPCs" onClose={vi.fn()}>
              <button type="button">First field</button>
            </Window>
          ) : null}
        </div>
      );
    }

    const { rerender } = render(<Wrapper mounted={false} />);
    screen.getByRole("button", { name: "Opener" }).focus();

    rerender(<Wrapper mounted={true} />);
    expect(screen.getByRole("button", { name: "First field" })).toHaveFocus();

    rerender(<Wrapper mounted={false} />);
    expect(screen.getByRole("button", { name: "Opener" })).toHaveFocus();
  });

  it("does not steal focus on mount when autoFocus is false", () => {
    render(<button type="button">Opener</button>);
    screen.getByRole("button", { name: "Opener" }).focus();

    render(
      <Window title="NPCs" onClose={vi.fn()} autoFocus={false}>
        <button type="button">First field</button>
      </Window>,
    );

    expect(screen.getByRole("button", { name: "Opener" })).toHaveFocus();
  });

  it("still closes on Escape when autoFocus is false", async () => {
    const onClose = vi.fn();
    const user = userEvent.setup();
    render(
      <Window title="NPCs" onClose={onClose} autoFocus={false}>
        <button type="button">First field</button>
      </Window>,
    );

    screen.getByRole("button", { name: "First field" }).focus();
    await user.keyboard("{Escape}");

    expect(onClose).toHaveBeenCalledTimes(1);
  });
});
