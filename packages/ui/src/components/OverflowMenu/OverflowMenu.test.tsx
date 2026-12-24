import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { OverflowMenu } from "./OverflowMenu";
import { OverflowMenuItem } from "./OverflowMenuItem";

// Fixed panel footprint used across tests — a real one from CSS's
// `min-width: 220px` plus whatever content it holds; jsdom never lays out
// content, so it always reports 0 unless stubbed like this.
const PANEL_WIDTH = 240;
const PANEL_HEIGHT = 200;

function setTriggerRect(rect: Partial<DOMRect>) {
  vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockReturnValue({
    x: 0,
    y: 0,
    width: 0,
    height: 0,
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    toJSON: () => ({}),
    ...rect,
  } as DOMRect);
}

function setViewport(width: number, height: number) {
  Object.defineProperty(window, "innerWidth", {
    configurable: true,
    value: width,
  });
  Object.defineProperty(window, "innerHeight", {
    configurable: true,
    value: height,
  });
}

describe("OverflowMenu", () => {
  beforeEach(() => {
    Object.defineProperty(HTMLElement.prototype, "offsetWidth", {
      configurable: true,
      value: PANEL_WIDTH,
    });
    Object.defineProperty(HTMLElement.prototype, "offsetHeight", {
      configurable: true,
      value: PANEL_HEIGHT,
    });
    setViewport(1024, 800);
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it("opens the panel below the trigger when there is room below", async () => {
    setTriggerRect({ top: 100, bottom: 130, left: 50, right: 70 });
    const user = userEvent.setup();
    render(
      <OverflowMenu label="More actions">
        {() => <button type="button">Item</button>}
      </OverflowMenu>,
    );

    await user.click(screen.getByRole("button", { name: "More actions" }));

    const panel = screen.getByRole("menu");
    expect(panel.style.top).toBe("134px");
    expect(panel.style.left).toBe("50px");
  });

  // Reproduces the reported bug: a trigger dragged near the bottom of the
  // viewport (e.g. a Window titlebar control) with the default "down"
  // placement used to always open downward, clipping the panel off-screen.
  it("flips upward when the default downward placement would overflow the viewport", async () => {
    setTriggerRect({ top: 750, bottom: 780, left: 50, right: 70 });
    const user = userEvent.setup();
    render(
      <OverflowMenu label="More actions">
        {() => <button type="button">Item</button>}
      </OverflowMenu>,
    );

    await user.click(screen.getByRole("button", { name: "More actions" }));

    const panel = screen.getByRole("menu");
    // rect.top(750) - margin(4) - panelHeight(200)
    expect(panel.style.top).toBe("546px");
  });

  // iOS leaves innerHeight alone when the soft keyboard opens; only the
  // visual viewport shrinks. Sized against innerHeight, the panel opened
  // downward behind the keyboard.
  it("measures room against the visual viewport, so the keyboard isn't room", async () => {
    vi.stubGlobal("visualViewport", {
      offsetTop: 0,
      offsetLeft: 0,
      width: 1024,
      height: 400,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    });
    setTriggerRect({ top: 300, bottom: 330, left: 50, right: 70 });
    const user = userEvent.setup();
    render(
      <OverflowMenu label="More actions">
        {() => <button type="button">Item</button>}
      </OverflowMenu>,
    );

    await user.click(screen.getByRole("button", { name: "More actions" }));

    // Only 66px is visible below the trigger, so it opens upward:
    // rect.top(300) - margin(4) - panelHeight(200).
    expect(screen.getByRole("menu").style.top).toBe("96px");
  });

  it("flips downward when placement='up' would overflow the top of the viewport", async () => {
    setTriggerRect({ top: 20, bottom: 50, left: 50, right: 70 });
    const user = userEvent.setup();
    render(
      <OverflowMenu label="More actions" placement="up">
        {() => <button type="button">Item</button>}
      </OverflowMenu>,
    );

    await user.click(screen.getByRole("button", { name: "More actions" }));

    const panel = screen.getByRole("menu");
    // rect.bottom(50) + margin(4)
    expect(panel.style.top).toBe("54px");
  });

  it("clamps horizontally so the panel never overflows the right edge of the viewport", async () => {
    setTriggerRect({ top: 100, bottom: 130, left: 900, right: 920 });
    const user = userEvent.setup();
    render(
      <OverflowMenu label="More actions">
        {() => <button type="button">Item</button>}
      </OverflowMenu>,
    );

    await user.click(screen.getByRole("button", { name: "More actions" }));

    const panel = screen.getByRole("menu");
    // viewportWidth(1024) - panelWidth(240) - margin(4)
    expect(panel.style.left).toBe("780px");
  });

  // The panel shares its placement with the Combobox listbox now
  // (useAnchoredPanel), which brings the height cap with it: a menu with more
  // rows than the chosen side can hold scrolls them rather than running off
  // the screen edge with the last one unreachable.
  it("caps the panel to the room its side actually offers", async () => {
    setViewport(1024, 300);
    setTriggerRect({ top: 100, bottom: 130, left: 50, right: 70 });
    const user = userEvent.setup();
    render(
      <OverflowMenu label="More actions">
        {() => <button type="button">Item</button>}
      </OverflowMenu>,
    );

    await user.click(screen.getByRole("button", { name: "More actions" }));

    const panel = screen.getByRole("menu");
    // Neither side holds 200px, so it stays on the roomier one and takes what
    // is there: viewportHeight(300) - rect.bottom(130) - margin(4).
    expect(panel.style.maxHeight).toBe("166px");
    // And it is pulled up the 4px that keeps its own bottom edge off the
    // viewport's: 300 - 166 - 4, rather than the 134 it would sit at with
    // room to spare below.
    expect(panel.style.top).toBe("130px");
  });

  it("renders the panel's children once open", async () => {
    setTriggerRect({ top: 100, bottom: 130, left: 50, right: 70 });
    const user = userEvent.setup();
    render(
      <OverflowMenu label="More actions">
        {() => <button type="button">Do the thing</button>}
      </OverflowMenu>,
    );

    expect(screen.queryByText("Do the thing")).not.toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "More actions" }));

    expect(screen.getByText("Do the thing")).toBeInTheDocument();
  });
  it("announces its menu: haspopup, controls while open, and a named panel", async () => {
    setTriggerRect({ top: 100, bottom: 130, left: 50, right: 70 });
    const user = userEvent.setup();
    render(
      <OverflowMenu label="More map actions">
        {() => <OverflowMenuItem onClick={() => {}}>Export</OverflowMenuItem>}
      </OverflowMenu>,
    );

    const trigger = screen.getByRole("button", { name: "More map actions" });
    expect(trigger).toHaveAttribute("aria-haspopup", "menu");
    expect(trigger).not.toHaveAttribute("aria-controls");

    await user.click(trigger);

    const menu = screen.getByRole("menu", { name: "More map actions" });
    expect(menu.id).not.toBe("");
    expect(trigger).toHaveAttribute("aria-controls", menu.id);
  });

  it("moves focus into the panel and roves its items by arrow key", async () => {
    setTriggerRect({ top: 100, bottom: 130, left: 50, right: 70 });
    const user = userEvent.setup();
    render(
      <OverflowMenu label="More actions">
        {() => (
          <>
            <OverflowMenuItem>First</OverflowMenuItem>
            <OverflowMenuItem>Second</OverflowMenuItem>
            <OverflowMenuItem>Third</OverflowMenuItem>
          </>
        )}
      </OverflowMenu>,
    );

    await user.click(screen.getByRole("button", { name: "More actions" }));
    // Portaled to the end of <body>: without this, Tab inside a window
    // never reached it.
    expect(screen.getByRole("menuitem", { name: "First" })).toHaveFocus();

    await user.keyboard("{ArrowDown}");
    expect(screen.getByRole("menuitem", { name: "Second" })).toHaveFocus();
    await user.keyboard("{End}");
    expect(screen.getByRole("menuitem", { name: "Third" })).toHaveFocus();
    await user.keyboard("{ArrowDown}");
    expect(screen.getByRole("menuitem", { name: "First" })).toHaveFocus();
    await user.keyboard("{ArrowUp}");
    expect(screen.getByRole("menuitem", { name: "Third" })).toHaveFocus();
  });

  it("returns focus to its trigger when an item picked by keyboard closes it", async () => {
    setTriggerRect({ top: 100, bottom: 130, left: 50, right: 70 });
    const user = userEvent.setup();
    render(
      <OverflowMenu label="More actions">
        {(close) => (
          <OverflowMenuItem onClick={close}>Pick me</OverflowMenuItem>
        )}
      </OverflowMenu>,
    );

    await user.click(screen.getByRole("button", { name: "More actions" }));
    await user.keyboard("{Enter}");

    expect(screen.queryByRole("menu")).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "More actions" })).toHaveFocus();
  });

  it("leaves focus where an item already moved it", async () => {
    setTriggerRect({ top: 100, bottom: 130, left: 50, right: 70 });
    const user = userEvent.setup();
    render(
      <>
        <input aria-label="Elsewhere" />
        <OverflowMenu label="More actions">
          {(close) => (
            <OverflowMenuItem
              onClick={() => {
                screen.getByLabelText("Elsewhere").focus();
                close();
              }}
            >
              Go elsewhere
            </OverflowMenuItem>
          )}
        </OverflowMenu>
      </>,
    );

    await user.click(screen.getByRole("button", { name: "More actions" }));
    await user.keyboard("{Enter}");

    expect(screen.getByLabelText("Elsewhere")).toHaveFocus();
  });

  it("keeps Tab away from the window's trap and leaves the menu on its trigger", async () => {
    setTriggerRect({ top: 100, bottom: 130, left: 50, right: 70 });
    const onWindowKeyDown = vi.fn();
    const user = userEvent.setup();
    render(
      <div onKeyDown={onWindowKeyDown}>
        <OverflowMenu label="More actions">
          {() => (
            <>
              <OverflowMenuItem>First</OverflowMenuItem>
              <OverflowMenuItem>Last</OverflowMenuItem>
            </>
          )}
        </OverflowMenu>
      </div>,
    );

    await user.click(screen.getByRole("button", { name: "More actions" }));
    onWindowKeyDown.mockClear();
    await user.tab();
    expect(screen.getByRole("menuitem", { name: "Last" })).toHaveFocus();
    await user.tab();

    expect(onWindowKeyDown).not.toHaveBeenCalled();
    expect(screen.queryByRole("menu")).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "More actions" })).toHaveFocus();
  });

  // A menu lives inside a Window, whose focus trap closes the whole window on
  // Escape. The menu's Escape has to be spent before it gets there.
  it("closes only itself on Escape, not the window around it", async () => {
    setTriggerRect({ top: 100, bottom: 130, left: 50, right: 70 });
    const onWindowEscape = vi.fn();
    const user = userEvent.setup();
    render(
      <div
        onKeyDown={(event) => {
          if (event.key === "Escape" && !event.defaultPrevented) {
            onWindowEscape();
          }
        }}
      >
        <OverflowMenu label="More actions">
          {() => <button type="button">Do the thing</button>}
        </OverflowMenu>
      </div>,
    );

    await user.click(screen.getByRole("button", { name: "More actions" }));
    screen.getByText("Do the thing").focus();
    await user.keyboard("{Escape}");

    expect(screen.queryByText("Do the thing")).not.toBeInTheDocument();
    expect(onWindowEscape).not.toHaveBeenCalled();
    expect(screen.getByRole("button", { name: "More actions" })).toHaveFocus();

    // Closed, the menu no longer claims Escape: the window gets it.
    await user.keyboard("{Escape}");
    expect(onWindowEscape).toHaveBeenCalledTimes(1);
  });

  // Panels nest: BroadcastTargetPicker puts a Combobox inside this menu, and
  // a Combobox's listbox is portaled to document.body so a Window's scrolling
  // body cannot clip it. That makes the listbox a non-descendant of the menu
  // that logically contains it, which the outside-click dismiss must not read
  // as "outside" — otherwise picking an option closes the menu around it.
  it("stays open when a pointerdown lands in a nested portaled panel", async () => {
    const user = userEvent.setup();
    render(
      <OverflowMenu label="More actions">
        {() => <span>content</span>}
      </OverflowMenu>,
    );

    await user.click(screen.getByRole("button", { name: "More actions" }));
    expect(screen.getByRole("menu")).toBeInTheDocument();

    // Stand in for a Combobox listbox: portaled out of the menu, marked as an
    // anchored panel.
    const nested = document.createElement("div");
    nested.setAttribute("data-anchored-panel", "");
    const option = document.createElement("button");
    nested.appendChild(option);
    document.body.appendChild(nested);

    await user.click(option);

    expect(screen.getByRole("menu")).toBeInTheDocument();
    nested.remove();
  });

  // The other direction of the same nesting: this panel is portaled too, so
  // the menu a menu is opened from cannot recognise it by containment either.
  // Marking it costs one thing, deliberately accepted — `isInsideAnchoredPanel`
  // matches any anchored panel, so a click in one menu no longer dismisses
  // another. Two menus can only be open at once when one contains the other's
  // trigger, and that is precisely the case that wants to stay open.
  it("marks its own panel so a menu it is nested in does not dismiss it", async () => {
    const user = userEvent.setup();
    render(
      <OverflowMenu label="More actions">
        {() => <span>content</span>}
      </OverflowMenu>,
    );

    await user.click(screen.getByRole("button", { name: "More actions" }));

    expect(screen.getByRole("menu")).toHaveAttribute("data-anchored-panel");
  });

  it("still closes on a pointerdown that is genuinely outside", async () => {
    const user = userEvent.setup();
    render(
      <div>
        <OverflowMenu label="More actions">
          {() => <span>content</span>}
        </OverflowMenu>
        <button type="button">elsewhere</button>
      </div>,
    );

    await user.click(screen.getByRole("button", { name: "More actions" }));
    expect(screen.getByRole("menu")).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "elsewhere" }));

    expect(screen.queryByRole("menu")).not.toBeInTheDocument();
  });
});
