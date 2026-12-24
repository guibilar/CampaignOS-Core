import { act, renderHook } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { useWindowShortcuts } from "./useWindowShortcuts";
import { createDesktopWindowsStub } from "../lib/desktopWindowsStub";
import type { LayoutMap } from "./useDesktopLayout";
import type { DesktopWindowsApi } from "../lib/DesktopWindowsContext";

const LAYOUT: LayoutMap = {
  notes: { x: 0, y: 0, width: 300, height: 200, hidden: false, z: 1 },
  maps: { x: 0, y: 0, width: 300, height: 200, hidden: false, z: 2 },
  "entity:abc": { x: 0, y: 0, width: 300, height: 200, hidden: false, z: 3 },
};

const BOARD = { width: 1200, height: 800 };

function setup(
  overrides: Partial<DesktopWindowsApi> = {},
  canShow?: (id: string) => boolean,
) {
  const spies = {
    bringToFront: vi.fn(),
    minimize: vi.fn(),
    toggle: vi.fn(),
    closeWindow: vi.fn(),
    requestClose: vi.fn(),
    focusWindow: vi.fn(),
    toggleMaximize: vi.fn(),
    snapWindow: vi.fn(),
  };
  const onStartToggle = vi.fn();
  const desktop = createDesktopWindowsStub({
    layout: LAYOUT,
    getBoardSize: () => BOARD,
    ...spies,
    ...overrides,
  });

  renderHook(() =>
    useWindowShortcuts(desktop, {
      enabled: true,
      startOpen: false,
      onStartToggle,
      canShow,
    }),
  );

  return { ...spies, onStartToggle };
}

function press(init: KeyboardEventInit & { key: string }, target?: Element) {
  act(() => {
    const event = new KeyboardEvent("keydown", {
      bubbles: true,
      cancelable: true,
      ...init,
    });
    (target ?? window).dispatchEvent(event);
  });
}

beforeEach(() => {
  document.body.innerHTML = "";
});

describe("useWindowShortcuts", () => {
  it("Ctrl+Alt+] rotates the stack by raising the bottom window", () => {
    const { bringToFront } = setup();

    press({ key: "]", ctrlKey: true, altKey: true });

    expect(bringToFront).toHaveBeenCalledWith("notes");
  });

  it("Ctrl+Alt+[ flips to the previously-focused window", () => {
    const { bringToFront } = setup();

    press({ key: "[", ctrlKey: true, altKey: true });

    expect(bringToFront).toHaveBeenCalledWith("maps");
  });

  it("Alt+Arrow snaps, maximizes and minimizes the active window", () => {
    const { snapWindow, toggleMaximize, minimize } = setup();

    press({ key: "ArrowLeft", altKey: true });
    press({ key: "ArrowRight", altKey: true });
    press({ key: "ArrowUp", altKey: true });
    press({ key: "ArrowDown", altKey: true });

    expect(snapWindow).toHaveBeenCalledWith("entity:abc", "left", BOARD);
    expect(snapWindow).toHaveBeenCalledWith("entity:abc", "right", BOARD);
    expect(toggleMaximize).toHaveBeenCalledWith("entity:abc", BOARD);
    expect(minimize).toHaveBeenCalledWith("entity:abc");
  });

  // Through the window's own close request, which asks first when it holds
  // unsaved changes — closing straight from here skipped that confirm.
  it("Ctrl+Alt+W closes the active window through its guarded close request", () => {
    const { requestClose, closeWindow, toggle } = setup();

    press({ key: "w", ctrlKey: true, altKey: true });

    expect(requestClose).toHaveBeenCalledWith("entity:abc");
    expect(closeWindow).not.toHaveBeenCalled();
    expect(toggle).not.toHaveBeenCalled();
  });

  // A layout entry the shell can't draw (a disabled feature's window, or a
  // dynamic window with no content in this browser) can sit on top of the
  // z-stack; the shortcuts must act on the window actually on screen.
  it("skips windows the shell can't draw", () => {
    const { minimize, bringToFront } = setup({}, (id) => id !== "entity:abc");

    press({ key: "ArrowDown", altKey: true });
    expect(minimize).toHaveBeenCalledWith("maps");

    press({ key: "[", ctrlKey: true, altKey: true });
    expect(bringToFront).toHaveBeenCalledWith("notes");
  });

  it("moves focus into the window a cycle raises", () => {
    const { focusWindow } = setup();

    press({ key: "]", ctrlKey: true, altKey: true });

    expect(focusWindow).toHaveBeenCalledWith("notes");
  });

  it("Ctrl+Escape toggles the start menu", () => {
    const { onStartToggle } = setup();

    press({ key: "Escape", ctrlKey: true });

    expect(onStartToggle).toHaveBeenCalledTimes(1);
  });

  // Alt+Arrow is a word-wise caret move inside a text field on some platforms;
  // stealing it while someone is writing a note would be worse than having no
  // shortcut at all.
  it("ignores keystrokes aimed at a text field", () => {
    const { minimize } = setup();
    const input = document.createElement("input");
    document.body.appendChild(input);

    press({ key: "ArrowDown", altKey: true }, input);

    expect(minimize).not.toHaveBeenCalled();
  });

  it("ignores keystrokes aimed at a contenteditable", () => {
    const { minimize } = setup();
    const editor = document.createElement("div");
    editor.contentEditable = "true";
    // jsdom doesn't derive isContentEditable from the attribute.
    Object.defineProperty(editor, "isContentEditable", { value: true });
    document.body.appendChild(editor);

    press({ key: "ArrowDown", altKey: true }, editor);

    expect(minimize).not.toHaveBeenCalled();
  });

  it("stands down while a modal overlay owns the keyboard", () => {
    const { minimize } = setup();
    const palette = document.createElement("div");
    palette.setAttribute("aria-modal", "true");
    document.body.appendChild(palette);

    press({ key: "ArrowDown", altKey: true });

    expect(minimize).not.toHaveBeenCalled();
  });

  // The shared Modal is a native <dialog> with no aria-modal attribute — the
  // image cropper, every confirm. Shortcuts used to fire behind it.
  it("stands down while a native dialog is open", () => {
    const { minimize } = setup();
    const dialog = document.createElement("dialog");
    dialog.setAttribute("open", "");
    document.body.appendChild(dialog);

    press({ key: "ArrowDown", altKey: true });

    expect(minimize).not.toHaveBeenCalled();
  });

  // Windows are deliberately non-modal, so their aria-modal="false" must not
  // read as "an overlay is open" and disable every shortcut.
  it("still fires with a non-modal window dialog on the page", () => {
    const { minimize } = setup();
    const windowEl = document.createElement("div");
    windowEl.setAttribute("role", "dialog");
    windowEl.setAttribute("aria-modal", "false");
    document.body.appendChild(windowEl);

    press({ key: "ArrowDown", altKey: true });

    expect(minimize).toHaveBeenCalledWith("entity:abc");
  });

  it("does nothing on mobile, where there is no window shell", () => {
    const minimize = vi.fn();
    const desktop = createDesktopWindowsStub({
      layout: LAYOUT,
      getBoardSize: () => BOARD,
      minimize,
    });
    renderHook(() =>
      useWindowShortcuts(desktop, {
        enabled: false,
        startOpen: false,
        onStartToggle: vi.fn(),
      }),
    );

    press({ key: "ArrowDown", altKey: true });

    expect(minimize).not.toHaveBeenCalled();
  });

  it("leaves unbound combinations to the browser", () => {
    setup();
    const event = new KeyboardEvent("keydown", {
      key: "p",
      ctrlKey: true,
      bubbles: true,
      cancelable: true,
    });

    act(() => {
      window.dispatchEvent(event);
    });

    expect(event.defaultPrevented).toBe(false);
  });
});

// Ctrl+Alt+C addresses the chat window by name, so unlike the snap/close
// family it must work with nothing focused — and it surfaces rather than
// toggles, because the press that opens chat is usually the one prompted by a
// message arriving.
describe("the chat shortcut", () => {
  const CHAT = { key: "c", ctrlKey: true, altKey: true };

  it("opens chat when it is closed", () => {
    const { toggle } = setup({ layout: {} });

    press(CHAT);

    expect(toggle).toHaveBeenCalledWith("chat");
  });

  it("restores chat when it is minimized to the taskbar", () => {
    const restoreWindow = vi.fn();
    const { toggle } = setup({
      layout: {
        chat: {
          x: 0,
          y: 0,
          width: 300,
          height: 300,
          hidden: false,
          z: 1,
          minimized: true,
        },
      },
      restoreWindow,
    });

    press(CHAT);

    expect(restoreWindow).toHaveBeenCalledWith("chat");
    expect(toggle).not.toHaveBeenCalled();
  });

  it("raises chat when it is already open, rather than closing it", () => {
    const { bringToFront, toggle, closeWindow } = setup({
      layout: {
        chat: { x: 0, y: 0, width: 300, height: 300, hidden: false, z: 1 },
        notes: { x: 0, y: 0, width: 300, height: 200, hidden: false, z: 2 },
      },
    });

    press(CHAT);

    expect(bringToFront).toHaveBeenCalledWith("chat");
    expect(toggle).not.toHaveBeenCalled();
    expect(closeWindow).not.toHaveBeenCalled();
  });

  // Chat switched off for the campaign: there is no window to draw, so the
  // shortcut must not open an invisible layout entry on top of the stack —
  // and the keystroke goes back to the browser.
  it("does nothing when the shell can't draw chat", () => {
    const { toggle, bringToFront, focusWindow } = setup(
      { layout: {} },
      (id) => id !== "chat",
    );

    let event: KeyboardEvent | undefined;
    act(() => {
      event = new KeyboardEvent("keydown", {
        bubbles: true,
        cancelable: true,
        ...CHAT,
      });
      window.dispatchEvent(event);
    });

    expect(toggle).not.toHaveBeenCalled();
    expect(bringToFront).not.toHaveBeenCalled();
    expect(focusWindow).not.toHaveBeenCalled();
    expect(event?.defaultPrevented).toBe(false);
  });

  // The guards every binding shares: a shortcut must not fire while someone is
  // typing the letter it is bound to.
  it("does not fire while a text field has focus", () => {
    const { toggle, bringToFront } = setup({ layout: {} });
    const input = document.createElement("input");
    document.body.appendChild(input);

    press(CHAT, input);

    expect(toggle).not.toHaveBeenCalled();
    expect(bringToFront).not.toHaveBeenCalled();
    input.remove();
  });
});
