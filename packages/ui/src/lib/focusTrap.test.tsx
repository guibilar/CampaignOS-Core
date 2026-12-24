import { useRef } from "react";
import { fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";

import { getFocusableElements, useFocusTrap } from "./focusTrap";

function Harness({
  onEscape,
  withBodyField = true,
  autoFocus = true,
}: {
  onEscape: () => void;
  withBodyField?: boolean;
  autoFocus?: boolean;
}) {
  const rootRef = useRef<HTMLDivElement>(null);
  const handleKeyDown = useFocusTrap(rootRef, onEscape, autoFocus);

  return (
    <div>
      <button type="button">Sibling outside the trap</button>
      <div ref={rootRef} tabIndex={-1} onKeyDown={handleKeyDown}>
        <button type="button">Chrome button</button>
        {withBodyField ? (
          <div data-window-body>
            <input aria-label="First field" />
            <input aria-label="Last field" />
          </div>
        ) : null}
      </div>
    </div>
  );
}

function DialogHarness({ onEscape }: { onEscape: () => void }) {
  const rootRef = useRef<HTMLDivElement>(null);
  const handleKeyDown = useFocusTrap(rootRef, onEscape);

  return (
    <div ref={rootRef} tabIndex={-1} onKeyDown={handleKeyDown}>
      <button type="button">Chrome button</button>
      <div data-window-body>
        <input aria-label="Window field" />
        <dialog open>
          <button type="button">Dialog first</button>
          <button type="button">Dialog last</button>
        </dialog>
      </div>
    </div>
  );
}

describe("useFocusTrap", () => {
  it("leaves keys pressed inside an open dialog in the window to the dialog", async () => {
    const onEscape = vi.fn();
    const user = userEvent.setup();
    render(<DialogHarness onEscape={onEscape} />);

    screen.getByRole("button", { name: "Dialog last" }).focus();
    await user.keyboard("{Escape}");
    // Escape in a confirm dialog dismisses the dialog, not the window.
    expect(onEscape).not.toHaveBeenCalled();

    await user.tab();
    // Not wrapped back onto the window's (modal-inert) title-bar chrome.
    expect(
      screen.getByRole("button", { name: "Chrome button" }),
    ).not.toHaveFocus();
  });

  it("moves focus into the container's body content on mount", () => {
    render(<Harness onEscape={vi.fn()} />);

    expect(screen.getByLabelText("First field")).toHaveFocus();
  });

  it("falls back to the first focusable chrome element when there's no body content", () => {
    render(<Harness onEscape={vi.fn()} withBodyField={false} />);

    expect(screen.getByRole("button", { name: "Chrome button" })).toHaveFocus();
  });

  it("calls onEscape when Escape is pressed", async () => {
    const onEscape = vi.fn();
    const user = userEvent.setup();
    render(<Harness onEscape={onEscape} />);

    await user.keyboard("{Escape}");

    expect(onEscape).toHaveBeenCalledTimes(1);
  });

  it("wraps Tab from the last focusable element back to the first", async () => {
    const user = userEvent.setup();
    render(<Harness onEscape={vi.fn()} />);

    screen.getByLabelText("Last field").focus();
    await user.tab();

    expect(screen.getByRole("button", { name: "Chrome button" })).toHaveFocus();
  });

  it("wraps Shift+Tab from the first focusable element back to the last", async () => {
    const user = userEvent.setup();
    render(<Harness onEscape={vi.fn()} />);

    screen.getByRole("button", { name: "Chrome button" }).focus();
    await user.tab({ shift: true });

    expect(screen.getByLabelText("Last field")).toHaveFocus();
  });

  it("keeps Shift+Tab inside when the container itself has focus", async () => {
    const user = userEvent.setup();
    render(<Harness onEscape={vi.fn()} />);

    // What a click on the window's background does: the root is tabIndex -1.
    (
      screen
        .getByLabelText("First field")
        .closest("[tabindex='-1']") as HTMLElement
    ).focus();
    await user.tab({ shift: true });

    expect(screen.getByLabelText("Last field")).toHaveFocus();
  });

  it("restores focus to the previously-focused element on unmount", () => {
    function Wrapper({ mounted }: { mounted: boolean }) {
      return (
        <div>
          <button type="button">Outside trigger</button>
          {mounted ? <Harness onEscape={vi.fn()} /> : null}
        </div>
      );
    }

    const { rerender } = render(<Wrapper mounted={false} />);
    screen.getByRole("button", { name: "Outside trigger" }).focus();
    expect(
      screen.getByRole("button", { name: "Outside trigger" }),
    ).toHaveFocus();

    rerender(<Wrapper mounted={true} />);
    expect(screen.getByLabelText("First field")).toHaveFocus();

    rerender(<Wrapper mounted={false} />);
    expect(
      screen.getAllByRole("button", { name: "Outside trigger" })[0],
    ).toHaveFocus();
  });

  it("does not pull focus back when the user has moved to another window", () => {
    function Wrapper({ mounted }: { mounted: boolean }) {
      return (
        <div>
          <button type="button">Outside trigger</button>
          <button type="button">Other window control</button>
          {mounted ? <Harness onEscape={vi.fn()} /> : null}
        </div>
      );
    }

    const { rerender } = render(<Wrapper mounted={false} />);
    screen.getByRole("button", { name: "Outside trigger" }).focus();
    rerender(<Wrapper mounted={true} />);
    screen.getByRole("button", { name: "Other window control" }).focus();

    rerender(<Wrapper mounted={false} />);
    expect(
      screen.getByRole("button", { name: "Other window control" }),
    ).toHaveFocus();
  });

  it("ignores Escape that only ends an IME composition", () => {
    const onEscape = vi.fn();
    render(<Harness onEscape={onEscape} />);
    fireEvent.keyDown(screen.getByLabelText("First field"), {
      key: "Escape",
      isComposing: true,
    });
    expect(onEscape).not.toHaveBeenCalled();
  });

  it("does not move focus on mount when autoFocus is false, but Escape still works", async () => {
    const onEscape = vi.fn();
    const user = userEvent.setup();
    render(<button type="button">Elsewhere</button>);
    screen.getByRole("button", { name: "Elsewhere" }).focus();

    render(<Harness onEscape={onEscape} autoFocus={false} />);

    expect(screen.getByRole("button", { name: "Elsewhere" })).toHaveFocus();

    screen.getByLabelText("First field").focus();
    await user.keyboard("{Escape}");

    expect(onEscape).toHaveBeenCalledTimes(1);
  });
});

describe("useFocusTrap Escape ownership", () => {
  it("leaves the window open when a control inside already spent the Escape", async () => {
    const onEscape = vi.fn();
    function Spender() {
      const rootRef = useRef<HTMLDivElement>(null);
      const handleKeyDown = useFocusTrap(rootRef, onEscape);
      return (
        <div ref={rootRef} onKeyDown={handleKeyDown}>
          <div data-window-body>
            <input
              aria-label="Combobox"
              onKeyDown={(event) => {
                if (event.key === "Escape") event.preventDefault();
              }}
            />
          </div>
        </div>
      );
    }
    const user = userEvent.setup();
    render(<Spender />);

    await user.keyboard("{Escape}");

    expect(onEscape).not.toHaveBeenCalled();
  });
});

describe("getFocusableElements", () => {
  it("skips elements Tab can never reach", () => {
    const container = document.createElement("div");
    container.innerHTML = `
      <input type="file" style="display: none" />
      <button type="button">Reachable</button>
      <button type="button" tabindex="-1">Inactive tab</button>
      <div hidden><button type="button">Hidden panel</button></div>
    `;
    document.body.appendChild(container);

    expect(
      getFocusableElements(container).map((element) => element.textContent),
    ).toEqual(["Reachable"]);

    container.remove();
  });

  it("skips controls inside a closed dialog, collapsed details, inert or display:none ancestors", () => {
    const container = document.createElement("div");
    container.innerHTML = `
      <button type="button">Reachable</button>
      <dialog><button type="button">Closed dialog</button></dialog>
      <dialog open><button type="button">Open dialog</button></dialog>
      <details><summary>Summary</summary><button type="button">Collapsed</button></details>
      <div inert><button type="button">Inert</button></div>
      <div style="display: none"><button type="button">Display none parent</button></div>
    `;
    document.body.appendChild(container);

    expect(
      getFocusableElements(container).map((element) => element.textContent),
      // A collapsed <details> still shows (and focuses) its summary; only
      // the content behind it is unreachable.
    ).toEqual(["Reachable", "Open dialog", "Summary"]);

    container.remove();
  });
});

function ClosedDialogHarness() {
  const rootRef = useRef<HTMLDivElement>(null);
  const handleKeyDown = useFocusTrap(rootRef, () => {});
  return (
    <div ref={rootRef} tabIndex={-1} onKeyDown={handleKeyDown}>
      <div data-window-body>
        <input aria-label="First field" />
        <input aria-label="Last field" />
        <dialog>
          <button type="button">Invite</button>
        </dialog>
      </div>
    </div>
  );
}

describe("useFocusTrap with a closed dialog in the body", () => {
  it("still wraps Tab from the last real control back to the first", async () => {
    const user = userEvent.setup();
    render(<ClosedDialogHarness />);

    screen.getByLabelText("Last field").focus();
    await user.tab();

    expect(screen.getByLabelText("First field")).toHaveFocus();
  });
});

function DisclosureHarness() {
  const rootRef = useRef<HTMLDivElement>(null);
  const handleKeyDown = useFocusTrap(rootRef, () => {});
  return (
    <div ref={rootRef} tabIndex={-1} onKeyDown={handleKeyDown}>
      <div data-window-body>
        <input aria-label="First field" />
        <details open>
          <summary>More</summary>
          <input aria-label="Inside field" />
        </details>
        <span data-testid="plain" tabIndex={-1}>
          plain
        </span>
        <button type="button">Save</button>
      </div>
    </div>
  );
}

describe("useFocusTrap with a disclosure", () => {
  it("treats a summary as part of the trap instead of wrapping to the top", () => {
    render(<DisclosureHarness />);
    const summary = screen.getByText("More");
    summary.focus();

    fireEvent.keyDown(summary, { key: "Tab" });

    // The trap leaves an in-list, non-last element to the browser's own Tab.
    expect(summary).toHaveFocus();
  });

  it("moves an unlisted focused element to its neighbour in document order", () => {
    render(<DisclosureHarness />);
    const plain = screen.getByTestId("plain");
    plain.focus();

    fireEvent.keyDown(plain, { key: "Tab" });
    expect(screen.getByRole("button", { name: "Save" })).toHaveFocus();

    plain.focus();
    fireEvent.keyDown(plain, { key: "Tab", shiftKey: true });
    expect(screen.getByLabelText("Inside field")).toHaveFocus();
  });
});
