import { act, fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { Combobox } from "./Combobox";
import type { ComboboxOption } from "./Combobox";

const options: ComboboxOption[] = [
  { id: "e-1", label: "Carlos Mendoza", group: "Character" },
  { id: "e-2", label: "Beatriz Moreau", group: "Character" },
  { id: "e-3", label: "The Rack", group: "Location" },
];

function renderCombobox(
  overrides: Partial<Parameters<typeof Combobox>[0]> = {},
) {
  const props = {
    id: "entity-picker",
    value: "",
    onChange: vi.fn(),
    options,
    ...overrides,
  };

  const utils = render(<Combobox {...props} />);
  return { ...utils, props };
}

describe("Combobox", () => {
  it("doesn't let a synthetic mouseenter take over the keyboard highlight", async () => {
    const user = userEvent.setup();
    const { props } = renderCombobox();

    await user.click(screen.getByRole("combobox"));
    await user.keyboard("{ArrowDown}");
    fireEvent.mouseEnter(screen.getByRole("option", { name: "The Rack" }));
    await user.keyboard("{Enter}");

    expect(props.onChange).not.toHaveBeenCalledWith("e-3");
  });

  it("follows the pointer once it really moves over an option", async () => {
    const user = userEvent.setup();
    const { props } = renderCombobox();

    await user.click(screen.getByRole("combobox"));
    fireEvent.mouseMove(screen.getByRole("option", { name: "The Rack" }));
    await user.keyboard("{Enter}");

    expect(props.onChange).toHaveBeenCalledWith("e-3");
  });

  it("displays the selected option's label when not being edited", () => {
    renderCombobox({ value: "e-2" });

    expect(screen.getByRole("combobox")).toHaveValue("Beatriz Moreau");
  });

  it("shows every option, grouped, once focused", async () => {
    const user = userEvent.setup();
    renderCombobox();

    await user.click(screen.getByRole("combobox"));

    expect(screen.getByRole("listbox")).toBeInTheDocument();
    expect(screen.getByText("Character")).toBeInTheDocument();
    expect(screen.getByText("Location")).toBeInTheDocument();
    expect(
      screen.getByRole("option", { name: "Carlos Mendoza" }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("option", { name: "The Rack" }),
    ).toBeInTheDocument();
  });

  it("stays closed on programmatic focus by default", async () => {
    const user = userEvent.setup();
    renderCombobox({ value: "e-2" });
    const input = screen.getByRole("combobox");

    act(() => input.focus());

    expect(screen.queryByRole("listbox")).not.toBeInTheDocument();
    expect(input).toHaveValue("Beatriz Moreau");

    // ...but a deliberate click still opens it.
    await user.click(input);
    expect(screen.getByRole("listbox")).toBeInTheDocument();
  });

  it("opens on focus when openOnFocus is set", () => {
    renderCombobox({ openOnFocus: true });

    act(() => screen.getByRole("combobox").focus());

    expect(screen.getByRole("listbox")).toBeInTheDocument();
  });

  it("filters options as the user types, case-insensitively", async () => {
    const user = userEvent.setup();
    renderCombobox();

    await user.click(screen.getByRole("combobox"));
    await user.type(screen.getByRole("combobox"), "rack");

    expect(
      screen.getByRole("option", { name: "The Rack" }),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole("option", { name: "Carlos Mendoza" }),
    ).not.toBeInTheDocument();
  });

  it("shows a no-matches message when nothing filters through", async () => {
    const user = userEvent.setup();
    renderCombobox();

    await user.click(screen.getByRole("combobox"));
    await user.type(screen.getByRole("combobox"), "zzz-nope");

    expect(screen.getByText("No matches")).toBeInTheDocument();
  });

  it("calls onChange and closes the listbox when an option is clicked", async () => {
    const user = userEvent.setup();
    const { props } = renderCombobox();

    await user.click(screen.getByRole("combobox"));
    await user.click(screen.getByRole("option", { name: "The Rack" }));

    expect(props.onChange).toHaveBeenCalledWith("e-3");
    expect(screen.queryByRole("listbox")).not.toBeInTheDocument();
  });

  it("supports full keyboard selection: opening highlights the first option, ArrowDown moves on, Enter commits", async () => {
    const user = userEvent.setup();
    const { props } = renderCombobox();

    await user.click(screen.getByRole("combobox"));
    await user.keyboard("{ArrowDown}");
    await user.keyboard("{Enter}");

    expect(props.onChange).toHaveBeenCalledWith("e-2");
  });

  it("moves through options in the order they are drawn when groups interleave", async () => {
    const user = userEvent.setup();
    const { props } = renderCombobox({
      options: [
        { id: "a", label: "Alpha", group: "Character" },
        { id: "b", label: "Bravo", group: "Location" },
        { id: "c", label: "Charlie", group: "Character" },
      ],
    });

    await user.click(screen.getByRole("combobox"));
    // Drawn as Character: Alpha, Charlie; Location: Bravo.
    await user.keyboard("{ArrowDown}{Enter}");

    expect(props.onChange).toHaveBeenCalledWith("c");
  });

  it("leaves the value alone when Enter is pressed without moving the highlight", async () => {
    const user = userEvent.setup();
    const onSubmit = vi.fn((event: Event) => event.preventDefault());
    const onChange = vi.fn();
    render(
      <form onSubmit={onSubmit as never}>
        <Combobox
          id="session"
          value="e-3"
          onChange={onChange}
          options={options}
        />
      </form>,
    );

    await user.click(screen.getByRole("combobox"));
    await user.keyboard("{Enter}");

    // Tabbing in and pressing Enter to submit must not pick the first option.
    expect(onChange).not.toHaveBeenCalled();
    expect(onSubmit).toHaveBeenCalled();
    expect(screen.getByRole("combobox")).toHaveValue("The Rack");
  });

  it("opens on the current value and marks it, not the highlight, as selected", async () => {
    const user = userEvent.setup();
    renderCombobox({ value: "e-3" });

    await user.click(screen.getByRole("combobox"));

    expect(screen.getByRole("combobox")).toHaveAttribute(
      "aria-activedescendant",
      "entity-picker-option-e-3",
    );
    expect(screen.getByRole("option", { name: "The Rack" })).toHaveAttribute(
      "aria-selected",
      "true",
    );
    expect(
      screen.getByRole("option", { name: "Carlos Mendoza" }),
    ).toHaveAttribute("aria-selected", "false");
  });

  it("commits the first match on Enter after typing a query", async () => {
    const user = userEvent.setup();
    const { props } = renderCombobox({ value: "e-1" });

    await user.click(screen.getByRole("combobox"));
    await user.type(screen.getByRole("combobox"), "rack");
    await user.keyboard("{Enter}");

    expect(props.onChange).toHaveBeenCalledWith("e-3");
  });

  it("ignores an Enter that finishes an IME composition", () => {
    const { props } = renderCombobox();
    const input = screen.getByRole("combobox");

    fireEvent.focus(input);
    fireEvent.change(input, { target: { value: "ra" } });
    fireEvent.keyDown(input, { key: "Enter", keyCode: 229 });

    expect(props.onChange).not.toHaveBeenCalled();
  });

  it("scrolls the highlighted option into view", async () => {
    const user = userEvent.setup();
    const scrollIntoView = vi.fn();
    Element.prototype.scrollIntoView = scrollIntoView;
    renderCombobox();

    await user.click(screen.getByRole("combobox"));
    await user.keyboard("{ArrowDown}{ArrowDown}");

    expect(scrollIntoView).toHaveBeenLastCalledWith({ block: "nearest" });
    expect(scrollIntoView.mock.contexts.at(-1)).toBe(
      screen.getByRole("option", { name: "The Rack" }),
    );
    delete (Element.prototype as { scrollIntoView?: unknown }).scrollIntoView;
  });

  it("reopens on a click after a pick, while the field still has focus", async () => {
    const user = userEvent.setup();
    renderCombobox();

    await user.click(screen.getByRole("combobox"));
    await user.click(screen.getByRole("option", { name: "The Rack" }));
    expect(screen.queryByRole("listbox")).not.toBeInTheDocument();
    expect(screen.getByRole("combobox")).toHaveFocus();

    await user.click(screen.getByRole("combobox"));

    expect(screen.getByRole("listbox")).toBeInTheDocument();
  });

  it("labels each option group for assistive technology", async () => {
    const user = userEvent.setup();
    renderCombobox();

    await user.click(screen.getByRole("combobox"));

    expect(screen.getByRole("group", { name: "Location" })).toBeInTheDocument();
  });

  it("closes without changing the selection on Escape", async () => {
    const user = userEvent.setup();
    const { props } = renderCombobox({ value: "e-1" });

    await user.click(screen.getByRole("combobox"));
    await user.type(screen.getByRole("combobox"), "rack");
    await user.keyboard("{Escape}");

    expect(props.onChange).not.toHaveBeenCalled();
    expect(screen.queryByRole("listbox")).not.toBeInTheDocument();
    expect(screen.getByRole("combobox")).toHaveValue("Carlos Mendoza");
  });

  it("closes and shows its value again when tabbed away from", async () => {
    const user = userEvent.setup();
    render(
      <>
        <Combobox
          id="entity-picker"
          value="e-1"
          onChange={vi.fn()}
          options={options}
        />
        <button type="button">Next field</button>
      </>,
    );

    await user.click(screen.getByRole("combobox"));
    expect(screen.getByRole("listbox")).toBeInTheDocument();
    await user.tab();

    expect(screen.queryByRole("listbox")).not.toBeInTheDocument();
    expect(screen.getByRole("combobox")).toHaveValue("Carlos Mendoza");
  });

  it("closes and reverts the displayed label when clicking outside", async () => {
    const user = userEvent.setup();
    renderCombobox({ value: "e-1" });

    await user.click(screen.getByRole("combobox"));
    await user.type(screen.getByRole("combobox"), "rack");
    await user.click(document.body);

    expect(screen.queryByRole("listbox")).not.toBeInTheDocument();
    expect(screen.getByRole("combobox")).toHaveValue("Carlos Mendoza");
  });

  it("renders an option's description under its label", async () => {
    const user = userEvent.setup();
    renderCombobox({
      options: [
        { id: "s-1", label: "Wrack", description: "1 magic point · instant" },
      ],
    });

    await user.click(screen.getByRole("combobox"));

    expect(screen.getByText("1 magic point · instant")).toBeInTheDocument();
  });

  it("filters on a description, not just the label", async () => {
    const user = userEvent.setup();
    renderCombobox({
      options: [
        { id: "s-1", label: "Wrack", description: "1 magic point · instant" },
        { id: "s-2", label: "Flesh Ward", description: "variable · 1 round" },
      ],
    });

    await user.click(screen.getByRole("combobox"));
    await user.type(screen.getByRole("combobox"), "instant");

    expect(screen.getByRole("option", { name: /Wrack/ })).toBeInTheDocument();
    expect(
      screen.queryByRole("option", { name: /Flesh Ward/ }),
    ).not.toBeInTheDocument();
  });

  it("associates the input with an external label via id", () => {
    render(
      <div>
        <label htmlFor="entity-picker">Source</label>
        <Combobox
          id="entity-picker"
          value=""
          onChange={vi.fn()}
          options={options}
        />
      </div>,
    );

    expect(screen.getByLabelText("Source")).toBeInTheDocument();
  });
  // The listbox escapes its window rather than being clipped by it. A
  // Window's body scrolls and hides overflow, and also sets
  // `container-type: inline-size`, which makes it a containing block for
  // `position: fixed` too — so nothing short of a portal gets the list out.
  describe("the portaled listbox", () => {
    it("renders outside the field, at the document body", async () => {
      const user = userEvent.setup();
      const { container } = render(
        <Combobox id="picker" value="" onChange={vi.fn()} options={options} />,
      );

      await user.click(screen.getByRole("combobox"));

      const listbox = screen.getByRole("listbox");
      expect(container).not.toContainElement(listbox);
      expect(document.body).toContainElement(listbox);
    });

    // The regression the portal could easily introduce: the outside-click
    // handler tests the field for containment, and the portaled list is not
    // inside it — so a click on an option would close the list and unmount
    // the option before its own click fired.
    it("still selects an option that is clicked", async () => {
      const user = userEvent.setup();
      const onChange = vi.fn();
      render(
        <Combobox id="picker" value="" onChange={onChange} options={options} />,
      );

      await user.click(screen.getByRole("combobox"));
      await user.click(screen.getByRole("option", { name: /Carlos Mendoza/ }));

      expect(onChange).toHaveBeenCalledWith("e-1");
    });

    it("closes on a click that is genuinely outside", async () => {
      const user = userEvent.setup();
      render(
        <div>
          <Combobox id="picker" value="" onChange={vi.fn()} options={options} />
          <button type="button">elsewhere</button>
        </div>,
      );

      await user.click(screen.getByRole("combobox"));
      expect(screen.getByRole("listbox")).toBeInTheDocument();

      await user.click(screen.getByRole("button", { name: "elsewhere" }));

      expect(screen.queryByRole("listbox")).not.toBeInTheDocument();
    });

    it("takes its position and width from the field", async () => {
      const user = userEvent.setup();
      render(
        <Combobox id="picker" value="" onChange={vi.fn()} options={options} />,
      );

      await user.click(screen.getByRole("combobox"));

      // jsdom reports a zero rect for everything, so this asserts the shape
      // of what the hook applies rather than real geometry: placed in the
      // viewport, sized to the anchor, and capped so it can always scroll.
      const listbox = screen.getByRole("listbox");
      expect(listbox.style.position).toBe("fixed");
      expect(listbox.style.maxHeight).not.toBe("");
    });
  });

  // A panel that opens upward derives its `top` from its own height, so it
  // has to be re-placed every time that height changes — which, for a
  // filterable listbox, is every keystroke. These tests fake the one thing
  // jsdom refuses to provide: layout. Every rect is empty and every
  // offsetHeight is 0 there, so the geometry below is stubbed to the real
  // shape of the case the portal was built for — the chat composer's channel
  // picker, sitting 40px off the bottom of a short viewport.
  //
  // The listbox's stubbed height is deliberately capped by whatever
  // `max-height` is on the element, because that is what a browser does and
  // it is the whole reason the hook's own measurement used to ratchet: it was
  // reading back the cap it had written itself.
  describe("staying put as the list reflows", () => {
    const OPTION_HEIGHT = 30;
    const VIEWPORT_WIDTH = 1200;
    const VIEWPORT_HEIGHT = 700;

    // jsdom fires no ResizeObserver ever (setupTests stubs a no-op one so
    // unrelated suites don't throw on construction), and the callback firing
    // is the behaviour under test — so this stub lets the test play the part
    // of the browser noticing the panel changed size.
    class TestResizeObserver implements ResizeObserver {
      static live = new Set<TestResizeObserver>();

      constructor(private readonly callback: ResizeObserverCallback) {}

      observe() {
        TestResizeObserver.live.add(this);
      }

      unobserve() {
        TestResizeObserver.live.delete(this);
      }

      disconnect() {
        TestResizeObserver.live.delete(this);
      }

      static fireAll() {
        for (const observer of TestResizeObserver.live) {
          observer.callback([], observer);
        }
      }
    }

    function reflow() {
      act(() => {
        TestResizeObserver.fireAll();
      });
    }

    function channels(count: number): ComboboxOption[] {
      return Array.from({ length: count }, (_, index) => ({
        id: `c-${index + 1}`,
        label: `Channel ${index + 1}`,
      }));
    }

    // Mutable so a test can move the field mid-flight, the way dragging the
    // window it lives in does.
    let fieldRect = { top: 630, bottom: 660, left: 100, right: 300 };
    const originalOffsetHeight = Object.getOwnPropertyDescriptor(
      HTMLElement.prototype,
      "offsetHeight",
    );

    beforeEach(() => {
      fieldRect = { top: 630, bottom: 660, left: 100, right: 300 };
      TestResizeObserver.live.clear();
      vi.stubGlobal("ResizeObserver", TestResizeObserver);
      vi.stubGlobal("innerWidth", VIEWPORT_WIDTH);
      vi.stubGlobal("innerHeight", VIEWPORT_HEIGHT);

      Object.defineProperty(HTMLElement.prototype, "offsetHeight", {
        configurable: true,
        get(this: HTMLElement) {
          if (this.getAttribute("role") !== "listbox") {
            return 0;
          }
          const rows = this.querySelectorAll('[role="option"]').length;
          const cap = Number.parseFloat(this.style.maxHeight);
          return Number.isNaN(cap)
            ? rows * OPTION_HEIGHT
            : Math.min(rows * OPTION_HEIGHT, cap);
        },
      });

      vi.spyOn(
        HTMLElement.prototype,
        "getBoundingClientRect",
      ).mockImplementation(
        () =>
          ({
            ...fieldRect,
            x: fieldRect.left,
            y: fieldRect.top,
            width: fieldRect.right - fieldRect.left,
            height: fieldRect.bottom - fieldRect.top,
            toJSON: () => ({}),
          }) as DOMRect,
      );
    });

    afterEach(() => {
      if (originalOffsetHeight) {
        Object.defineProperty(
          HTMLElement.prototype,
          "offsetHeight",
          originalOffsetHeight,
        );
      }
      vi.unstubAllGlobals();
      vi.restoreAllMocks();
    });

    it("re-places an upward listbox against its field when filtering shortens the list", () => {
      render(
        <Combobox
          id="channel"
          value=""
          onChange={vi.fn()}
          options={channels(8)}
        />,
      );

      fireEvent.click(screen.getByRole("combobox"));

      const listbox = screen.getByRole("listbox");
      // Eight rows (240px) can't fit the 36px under the field, so it opens
      // upward: field top (630) - margin (4) - 240.
      expect(listbox.style.top).toBe("386px");

      fireEvent.change(screen.getByRole("combobox"), {
        target: { value: "Channel 3" },
      });
      reflow();

      // One row (30px) now, still above the field: 630 - 4 - 30. Without the
      // re-measure the panel kept the eight-row `top` and hung 210px clear of
      // the field it belongs to. It stays *above* rather than dropping back
      // under the field, which 30px would now fit — a list that hops across
      // its own field as you type is worse than one that opens on the far
      // side to begin with.
      expect(listbox.style.top).toBe("596px");
    });

    it("uses the room the viewport offers again after the field moves, instead of keeping its old cap", () => {
      fieldRect = { top: 300, bottom: 330, left: 100, right: 300 };
      render(
        <Combobox
          id="channel"
          value=""
          onChange={vi.fn()}
          options={channels(30)}
        />,
      );

      fireEvent.click(screen.getByRole("combobox"));

      const listbox = screen.getByRole("listbox");
      // 900px of rows against the 366px below the field (700 - 330 - 4), so
      // the list is capped and scrolls.
      expect(listbox.style.maxHeight).toBe("366px");

      // The window this field sits in is dragged up the desktop, opening up
      // another 200px underneath it.
      fieldRect = { top: 100, bottom: 130, left: 100, right: 300 };
      fireEvent(window, new Event("resize"));

      // 700 - 130 - 4. Reading `offsetHeight` straight off the panel would
      // have measured the 366px cap from the previous run as if it were the
      // list's real height and re-applied it — the cap could only ever
      // shrink, for as long as the panel stayed open.
      expect(listbox.style.maxHeight).toBe("566px");
    });

    it("leaves the cap on the panel after a measurement that changes nothing", () => {
      render(
        <Combobox
          id="channel"
          value=""
          onChange={vi.fn()}
          options={channels(8)}
        />,
      );

      fireEvent.click(screen.getByRole("combobox"));
      const listbox = screen.getByRole("listbox");
      expect(listbox.style.maxHeight).toBe("240px");

      reflow();

      // Measuring the natural height means taking the cap off the element
      // and putting it back. React writes a style property only when it sees
      // it change between renders, and a measurement that resolves to the
      // same numbers renders nothing at all — so if the cap were not restored
      // by hand, the panel would be left uncapped and free to run off the
      // screen.
      expect(listbox.style.maxHeight).toBe("240px");
    });
  });
});
