import { fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";

import { Tabs } from "./Tabs";

// jsdom does no layout: every element reports scrollWidth === clientWidth === 0,
// so a strip is never overflowing unless a test makes it so. These patch the
// prototype because the tablist element is created inside Tabs and there is no
// seam to hand it a stub through.
function stubOverflow({
  scrollWidth = 600,
  clientWidth = 400,
  scrollLeft = 0,
}: { scrollWidth?: number; clientWidth?: number; scrollLeft?: number } = {}) {
  for (const [prop, value] of [
    ["scrollWidth", scrollWidth],
    ["clientWidth", clientWidth],
    ["scrollLeft", scrollLeft],
  ] as const) {
    Object.defineProperty(HTMLElement.prototype, prop, {
      configurable: true,
      writable: true,
      value,
    });
  }
}

afterEach(() => {
  for (const prop of ["scrollWidth", "clientWidth", "scrollLeft"]) {
    delete (HTMLElement.prototype as Record<string, unknown>)[prop];
  }
});

const items = [
  { id: "overview", label: "Overview" },
  { id: "notes", label: "Notes" },
  { id: "history", label: "History" },
];

describe("Tabs", () => {
  it("watches each tab's size, not just the strip's, for the scroll arrows", () => {
    const observed: Element[] = [];
    vi.stubGlobal(
      "ResizeObserver",
      class {
        observe(element: Element) {
          observed.push(element);
        }
        disconnect() {}
        unobserve() {}
      },
    );
    render(
      <Tabs items={items} activeId="overview" onChange={vi.fn()}>
        <p>Panel</p>
      </Tabs>,
    );

    for (const tab of screen.getAllByRole("tab")) {
      expect(observed).toContain(tab);
    }
    vi.unstubAllGlobals();
  });

  it("keeps exactly one tab focusable when activeId matches no item", () => {
    render(
      <Tabs items={items} activeId="missing" onChange={vi.fn()}>
        <p>Panel</p>
      </Tabs>,
    );

    const focusable = screen
      .getAllByRole("tab")
      .filter((tab) => tab.getAttribute("tabindex") === "0");
    expect(focusable).toHaveLength(1);
    expect(focusable[0]).toHaveTextContent("Overview");
  });

  it("renders all tab labels", () => {
    render(
      <Tabs items={items} activeId="overview" onChange={vi.fn()}>
        Overview content
      </Tabs>,
    );

    expect(screen.getByRole("tab", { name: "Overview" })).toBeInTheDocument();
    expect(screen.getByRole("tab", { name: "Notes" })).toBeInTheDocument();
    expect(screen.getByRole("tab", { name: "History" })).toBeInTheDocument();
  });

  it("renders the tablist and panel roles", () => {
    render(
      <Tabs items={items} activeId="overview" onChange={vi.fn()}>
        <p>Overview content</p>
      </Tabs>,
    );

    expect(screen.getByRole("tablist")).toBeInTheDocument();
    expect(screen.getByRole("tabpanel")).toHaveTextContent("Overview content");
  });

  it("calls onChange with the clicked tab's id", async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    render(
      <Tabs items={items} activeId="overview" onChange={onChange}>
        Overview content
      </Tabs>,
    );

    await user.click(screen.getByRole("tab", { name: "Notes" }));

    expect(onChange).toHaveBeenCalledWith("notes");
  });

  it("reflects the active tab via aria-selected", () => {
    render(
      <Tabs items={items} activeId="notes" onChange={vi.fn()}>
        Notes content
      </Tabs>,
    );

    expect(screen.getByRole("tab", { name: "Overview" })).toHaveAttribute(
      "aria-selected",
      "false",
    );
    expect(screen.getByRole("tab", { name: "Notes" })).toHaveAttribute(
      "aria-selected",
      "true",
    );
    expect(screen.getByRole("tab", { name: "History" })).toHaveAttribute(
      "aria-selected",
      "false",
    );
  });

  it("moves selection to the next tab on ArrowRight", async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    render(
      <Tabs items={items} activeId="overview" onChange={onChange}>
        Overview content
      </Tabs>,
    );

    screen.getByRole("tab", { name: "Overview" }).focus();
    await user.keyboard("{ArrowRight}");

    expect(onChange).toHaveBeenCalledWith("notes");
  });

  it("wraps to the first tab on ArrowRight from the last tab", async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    render(
      <Tabs items={items} activeId="history" onChange={onChange}>
        History content
      </Tabs>,
    );

    screen.getByRole("tab", { name: "History" }).focus();
    await user.keyboard("{ArrowRight}");

    expect(onChange).toHaveBeenCalledWith("overview");
  });

  it("moves selection to the previous tab on ArrowLeft", async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    render(
      <Tabs items={items} activeId="notes" onChange={onChange}>
        Notes content
      </Tabs>,
    );

    screen.getByRole("tab", { name: "Notes" }).focus();
    await user.keyboard("{ArrowLeft}");

    expect(onChange).toHaveBeenCalledWith("overview");
  });

  it("wraps to the last tab on ArrowLeft from the first tab", async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    render(
      <Tabs items={items} activeId="overview" onChange={onChange}>
        Overview content
      </Tabs>,
    );

    screen.getByRole("tab", { name: "Overview" }).focus();
    await user.keyboard("{ArrowLeft}");

    expect(onChange).toHaveBeenCalledWith("history");
  });

  it("jumps to the first tab on Home", async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    render(
      <Tabs items={items} activeId="history" onChange={onChange}>
        History content
      </Tabs>,
    );

    screen.getByRole("tab", { name: "History" }).focus();
    await user.keyboard("{Home}");

    expect(onChange).toHaveBeenCalledWith("overview");
  });

  it("jumps to the last tab on End", async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    render(
      <Tabs items={items} activeId="overview" onChange={onChange}>
        Overview content
      </Tabs>,
    );

    screen.getByRole("tab", { name: "Overview" }).focus();
    await user.keyboard("{End}");

    expect(onChange).toHaveBeenCalledWith("history");
  });

  it("moves focus to the newly selected tab on keyboard navigation", async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    render(
      <Tabs items={items} activeId="overview" onChange={onChange}>
        Overview content
      </Tabs>,
    );

    screen.getByRole("tab", { name: "Overview" }).focus();
    await user.keyboard("{ArrowRight}");

    expect(screen.getByRole("tab", { name: "Notes" })).toHaveFocus();
  });

  describe("overflow affordances", () => {
    it("shows no scroll arrows when every tab fits", () => {
      render(
        <Tabs items={items} activeId="overview" onChange={vi.fn()}>
          Overview content
        </Tabs>,
      );

      expect(
        document.querySelectorAll("button[aria-hidden='true']"),
      ).toHaveLength(0);
      expect(screen.getByRole("tablist")).toHaveAttribute(
        "data-overflowing",
        "false",
      );
    });

    it("shows both arrows once the strip is wider than its container", () => {
      stubOverflow({ scrollLeft: 100 });
      render(
        <Tabs items={items} activeId="overview" onChange={vi.fn()}>
          Overview content
        </Tabs>,
      );

      const arrows = document.querySelectorAll<HTMLButtonElement>(
        "button[aria-hidden='true']",
      );
      expect(arrows).toHaveLength(2);
      expect(arrows[0]).not.toBeDisabled();
      expect(arrows[1]).not.toBeDisabled();
      expect(screen.getByRole("tablist")).toHaveAttribute(
        "data-overflowing",
        "true",
      );
    });

    it("disables the arrow for the edge already reached", () => {
      stubOverflow({ scrollLeft: 0 });
      render(
        <Tabs items={items} activeId="overview" onChange={vi.fn()}>
          Overview content
        </Tabs>,
      );

      const arrows = document.querySelectorAll<HTMLButtonElement>(
        "button[aria-hidden='true']",
      );
      // Nothing to the left yet, but 200px still to the right.
      expect(arrows[0]).toBeDisabled();
      expect(arrows[1]).not.toBeDisabled();
    });

    it("scrolls by most of a page in the arrow's direction", () => {
      stubOverflow({ scrollLeft: 100 });
      const scrollBy = vi.fn();
      Object.defineProperty(HTMLElement.prototype, "scrollBy", {
        configurable: true,
        writable: true,
        value: scrollBy,
      });

      render(
        <Tabs items={items} activeId="overview" onChange={vi.fn()}>
          Overview content
        </Tabs>,
      );

      const arrows = document.querySelectorAll<HTMLButtonElement>(
        "button[aria-hidden='true']",
      );
      fireEvent.click(arrows[1]);
      expect(scrollBy).toHaveBeenCalledWith({
        left: 320,
        behavior: "smooth",
      });

      fireEvent.click(arrows[0]);
      expect(scrollBy).toHaveBeenCalledWith({
        left: -320,
        behavior: "smooth",
      });
    });

    // The arrows duplicate an interaction the tablist's roving tabindex
    // already provides, and Left/Right inside a tablist already means
    // previous/next tab — two more focusable buttons would collide with that.
    it("keeps the arrows out of the accessibility tree and the tab order", () => {
      stubOverflow({ scrollLeft: 100 });
      render(
        <Tabs items={items} activeId="overview" onChange={vi.fn()}>
          Overview content
        </Tabs>,
      );

      const arrows = document.querySelectorAll<HTMLButtonElement>(
        "button[aria-hidden='true']",
      );
      for (const arrow of arrows) {
        expect(arrow).toHaveAttribute("tabindex", "-1");
      }
      // Only the tabs themselves are exposed as buttons/tabs to AT.
      expect(screen.getAllByRole("tab")).toHaveLength(3);
    });

    it("turns a vertical wheel into horizontal scrolling while overflowing", () => {
      stubOverflow({ scrollLeft: 100 });
      const scrollBy = vi.fn();
      Object.defineProperty(HTMLElement.prototype, "scrollBy", {
        configurable: true,
        writable: true,
        value: scrollBy,
      });

      render(
        <Tabs items={items} activeId="overview" onChange={vi.fn()}>
          Overview content
        </Tabs>,
      );

      const notCancelled = fireEvent.wheel(screen.getByRole("tablist"), {
        deltaY: 40,
        cancelable: true,
      });

      expect(scrollBy).toHaveBeenCalledWith({ left: 40 });
      // Claimed natively, so the enclosing window body doesn't scroll too.
      expect(notCancelled).toBe(false);
    });

    it("leaves the wheel alone when the strip fits", () => {
      const scrollBy = vi.fn();
      Object.defineProperty(HTMLElement.prototype, "scrollBy", {
        configurable: true,
        writable: true,
        value: scrollBy,
      });

      render(
        <Tabs items={items} activeId="overview" onChange={vi.fn()}>
          Overview content
        </Tabs>,
      );

      fireEvent.wheel(screen.getByRole("tablist"), { deltaY: 40 });

      expect(scrollBy).not.toHaveBeenCalled();
    });
  });

  it("points aria-controls only at the panel that is rendered, with safe ids", () => {
    render(
      <Tabs
        items={[
          { id: "map appearances", label: "Maps" },
          { id: "notes", label: "Notes" },
        ]}
        activeId="map appearances"
        onChange={vi.fn()}
      >
        Content
      </Tabs>,
    );
    const [active, inactive] = screen.getAllByRole("tab");
    const panel = screen.getByRole("tabpanel");
    expect(active).toHaveAttribute("aria-controls", panel.id);
    expect(panel.id).not.toMatch(/\s/);
    expect(inactive).not.toHaveAttribute("aria-controls");
    expect(panel).toHaveAttribute("aria-labelledby", active!.id);
  });
});
