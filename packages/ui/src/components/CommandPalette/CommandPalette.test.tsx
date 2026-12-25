import { fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";

import { CommandPalette } from "./CommandPalette";
import type { CommandPaletteSection } from "./CommandPalette";

const sections: CommandPaletteSection[] = [
  {
    label: "Recent",
    items: [
      { id: "recent-1", label: "Whisper Amulet" },
      { id: "recent-2", label: "Chapter 3" },
    ],
  },
  {
    label: "Actions",
    items: [
      { id: "action-1", label: "New entity" },
      { id: "action-2", label: "Export campaign" },
    ],
  },
];

function renderPalette(
  overrides: Partial<Parameters<typeof CommandPalette>[0]> = {},
) {
  const props = {
    open: true,
    query: "",
    onQueryChange: vi.fn(),
    sections,
    activeId: null as string | null,
    onActiveChange: vi.fn(),
    onCommit: vi.fn(),
    onClose: vi.fn(),
    ...overrides,
  };

  const utils = render(<CommandPalette {...props} />);
  return { ...utils, props };
}

describe("CommandPalette", () => {
  it("moves the highlight on real pointer movement, not on a synthetic mouseenter", () => {
    const { props } = renderPalette({ activeId: "recent-1" });
    const row = screen.getByText("Chapter 3").closest("[role='option']")!;

    // Keyboard scrolling slides rows under a resting cursor; browsers fire
    // mouseenter for each without the pointer moving.
    fireEvent.mouseEnter(row);
    expect(props.onActiveChange).not.toHaveBeenCalled();

    fireEvent.mouseMove(row);
    expect(props.onActiveChange).toHaveBeenCalledWith("recent-2");
  });

  it("renders nothing when open is false", () => {
    const { container } = renderPalette({ open: false });

    expect(container).toBeEmptyDOMElement();
  });

  it("renders section labels and items when open", () => {
    renderPalette();

    expect(screen.getByText("Recent")).toBeInTheDocument();
    expect(screen.getByText("Actions")).toBeInTheDocument();
    expect(screen.getByText("Whisper Amulet")).toBeInTheDocument();
    expect(screen.getByText("Chapter 3")).toBeInTheDocument();
    expect(screen.getByText("New entity")).toBeInTheDocument();
    expect(screen.getByText("Export campaign")).toBeInTheDocument();
    expect(screen.getByRole("dialog")).toBeInTheDocument();
  });

  it("calls onQueryChange when typing in the input", async () => {
    const user = userEvent.setup();
    const { props } = renderPalette();

    await user.type(screen.getByRole("combobox"), "hi");

    expect(props.onQueryChange).toHaveBeenCalledTimes(2);
    expect(props.onQueryChange).toHaveBeenNthCalledWith(1, "h");
    expect(props.onQueryChange).toHaveBeenNthCalledWith(2, "i");
  });

  it("moves activeId to the next item on ArrowDown", async () => {
    const user = userEvent.setup();
    const { props } = renderPalette({ activeId: "recent-1" });

    await user.click(screen.getByRole("combobox"));
    await user.keyboard("{ArrowDown}");

    expect(props.onActiveChange).toHaveBeenCalledWith("recent-2");
  });

  it("moves activeId to the previous item on ArrowUp", async () => {
    const user = userEvent.setup();
    const { props } = renderPalette({ activeId: "action-1" });

    await user.click(screen.getByRole("combobox"));
    await user.keyboard("{ArrowUp}");

    expect(props.onActiveChange).toHaveBeenCalledWith("recent-2");
  });

  it("clamps at the last item on ArrowDown and does not wrap", async () => {
    const user = userEvent.setup();
    const { props } = renderPalette({ activeId: "action-2" });

    await user.click(screen.getByRole("combobox"));
    await user.keyboard("{ArrowDown}");

    expect(props.onActiveChange).toHaveBeenCalledWith("action-2");
  });

  it("clamps at the first item on ArrowUp and does not wrap", async () => {
    const user = userEvent.setup();
    const { props } = renderPalette({ activeId: "recent-1" });

    await user.click(screen.getByRole("combobox"));
    await user.keyboard("{ArrowUp}");

    expect(props.onActiveChange).toHaveBeenCalledWith("recent-1");
  });

  it("calls onCommit with the active id on Enter", async () => {
    const user = userEvent.setup();
    const { props } = renderPalette({ activeId: "action-1" });

    await user.click(screen.getByRole("combobox"));
    await user.keyboard("{Enter}");

    expect(props.onCommit).toHaveBeenCalledWith("action-1");
  });

  it("does not call onCommit on Enter when activeId is null", async () => {
    const user = userEvent.setup();
    const { props } = renderPalette({ activeId: null });

    await user.click(screen.getByRole("combobox"));
    await user.keyboard("{Enter}");

    expect(props.onCommit).not.toHaveBeenCalled();
  });

  it("commits the first row on Enter after typing, with nothing highlighted", async () => {
    const user = userEvent.setup();
    const { props } = renderPalette({ activeId: null, query: "chap" });

    await user.click(screen.getByRole("combobox"));
    await user.keyboard("{Enter}");

    expect(props.onCommit).toHaveBeenCalledWith("recent-1");
  });

  it("skips escape-hatch rows when Enter picks the best match", async () => {
    const user = userEvent.setup();
    const { props } = renderPalette({
      activeId: null,
      query: "chap",
      enterFallbackSkipIds: ["recent-1"],
    });

    await user.click(screen.getByRole("combobox"));
    await user.keyboard("{Enter}");

    expect(props.onCommit).toHaveBeenCalledWith("recent-2");
  });

  it("falls back to a skipped row when it is the only one listed", async () => {
    const user = userEvent.setup();
    const { props } = renderPalette({
      activeId: null,
      query: "all",
      sections: [{ label: "Search", items: [{ id: "all", label: "See all" }] }],
      enterFallbackSkipIds: ["all"],
    });

    await user.click(screen.getByRole("combobox"));
    await user.keyboard("{Enter}");

    expect(props.onCommit).toHaveBeenCalledWith("all");
  });

  it("ignores an Enter that finishes an IME composition", () => {
    const { props } = renderPalette({ activeId: "recent-1" });

    fireEvent.keyDown(screen.getByRole("combobox"), {
      key: "Enter",
      keyCode: 229,
    });

    expect(props.onCommit).not.toHaveBeenCalled();
  });

  it("keeps Tab inside the panel", async () => {
    const user = userEvent.setup();
    render(
      <>
        <button type="button">Behind the scrim</button>
        <CommandPalette
          open
          query=""
          onQueryChange={vi.fn()}
          sections={sections}
          activeId={null}
          onActiveChange={vi.fn()}
          onCommit={vi.fn()}
          onClose={vi.fn()}
        />
      </>,
    );

    await user.click(screen.getByRole("combobox"));
    await user.tab();
    expect(screen.getByRole("combobox")).toHaveFocus();
    await user.tab({ shift: true });
    expect(screen.getByRole("combobox")).toHaveFocus();
  });

  it("closes on Escape pressed anywhere in the panel, once", () => {
    const { props } = renderPalette();

    fireEvent.keyDown(screen.getByRole("dialog"), { key: "Escape" });
    fireEvent.keyDown(screen.getByRole("combobox"), { key: "Escape" });

    expect(props.onClose).toHaveBeenCalledTimes(2);
  });

  it("labels each section as a group of options", () => {
    renderPalette();

    expect(screen.getByRole("group", { name: "Actions" })).toBeInTheDocument();
  });

  it("points aria-controls only at a list that exists", () => {
    renderPalette({ sections: [{ label: "Recent", items: [] }] });

    expect(screen.getByRole("combobox")).not.toHaveAttribute("aria-controls");
  });

  it("does not commit an active id that is no longer listed", async () => {
    const user = userEvent.setup();
    const { props } = renderPalette({ activeId: "gone-from-the-list" });

    await user.click(screen.getByRole("combobox"));
    await user.keyboard("{Enter}");

    expect(props.onCommit).not.toHaveBeenCalled();
    expect(screen.getByRole("combobox")).not.toHaveAttribute(
      "aria-activedescendant",
    );
  });

  it("closes only for a press that starts on the scrim", () => {
    const { props } = renderPalette();
    const scrim = screen.getByRole("dialog").parentElement!;

    // A drag from inside the panel released over the scrim.
    fireEvent.mouseDown(screen.getByRole("combobox"));
    fireEvent.click(scrim);
    expect(props.onClose).not.toHaveBeenCalled();

    fireEvent.mouseDown(scrim);
    fireEvent.click(scrim);
    expect(props.onClose).toHaveBeenCalledTimes(1);
  });

  it("calls onClose on Escape", async () => {
    const user = userEvent.setup();
    const { props } = renderPalette();

    await user.click(screen.getByRole("combobox"));
    await user.keyboard("{Escape}");

    expect(props.onClose).toHaveBeenCalledTimes(1);
  });

  it("calls onActiveChange and onCommit when clicking an item", async () => {
    const user = userEvent.setup();
    const { props } = renderPalette();

    await user.click(screen.getByText("New entity"));

    expect(props.onActiveChange).toHaveBeenCalledWith("action-1");
    expect(props.onCommit).toHaveBeenCalledWith("action-1");
  });

  it("calls onClose when clicking the backdrop but not when clicking inside the panel", async () => {
    const user = userEvent.setup();
    const { props } = renderPalette();

    await user.click(screen.getByRole("dialog"));
    expect(props.onClose).not.toHaveBeenCalled();

    const backdrop = screen.getByRole("dialog").parentElement!;
    await user.click(backdrop);

    expect(props.onClose).toHaveBeenCalledTimes(1);
  });

  it("shows a notice above the list, and never claims no matches under it", () => {
    renderPalette({
      sections: [{ label: "Recent", items: [] }],
      notice: "Couldn't search.",
    });

    expect(screen.getByRole("alert")).toHaveTextContent("Couldn't search.");
    expect(screen.queryByText("No matches")).not.toBeInTheDocument();
  });

  it("shows the empty message when every section has no items", () => {
    renderPalette({
      sections: [
        { label: "Recent", items: [] },
        { label: "Actions", items: [] },
      ],
    });

    expect(screen.getByText("No matches")).toBeInTheDocument();
    expect(screen.queryByText("Recent")).not.toBeInTheDocument();
  });

  it("returns focus to the opener when closed without committing", () => {
    const props = {
      query: "",
      onQueryChange: vi.fn(),
      sections,
      activeId: null as string | null,
      onActiveChange: vi.fn(),
      onCommit: vi.fn(),
      onClose: vi.fn(),
    };
    const { rerender } = render(
      <>
        <button type="button">Opener</button>
        <CommandPalette open={false} {...props} />
      </>,
    );
    screen.getByRole("button", { name: "Opener" }).focus();
    rerender(
      <>
        <button type="button">Opener</button>
        <CommandPalette open {...props} />
      </>,
    );
    expect(screen.getByRole("combobox")).toHaveFocus();
    rerender(
      <>
        <button type="button">Opener</button>
        <CommandPalette open={false} {...props} />
      </>,
    );
    expect(screen.getByRole("button", { name: "Opener" })).toHaveFocus();
  });

  it("leaves focus alone after a commit", () => {
    const props = {
      query: "",
      onQueryChange: vi.fn(),
      sections,
      activeId: null as string | null,
      onActiveChange: vi.fn(),
      onCommit: vi.fn(),
      onClose: vi.fn(),
    };
    const { rerender } = render(
      <>
        <button type="button">Opener</button>
        <CommandPalette open={false} {...props} />
      </>,
    );
    screen.getByRole("button", { name: "Opener" }).focus();
    rerender(
      <>
        <button type="button">Opener</button>
        <CommandPalette open {...props} />
      </>,
    );
    fireEvent.click(screen.getByText("Chapter 3"));
    rerender(
      <>
        <button type="button">Opener</button>
        <CommandPalette open={false} {...props} />
      </>,
    );
    expect(screen.getByRole("button", { name: "Opener" })).not.toHaveFocus();
  });

  it("names the dialog and the input, and reports expansion honestly", () => {
    renderPalette({ sections: [] });
    expect(
      screen.getByRole("dialog", { name: "Command palette" }),
    ).toBeInTheDocument();
    const input = screen.getByRole("combobox", {
      name: "Search commands and campaign content",
    });
    expect(input).toHaveAttribute("aria-expanded", "false");
  });

  it("ignores Escape that only ends an IME composition", () => {
    const { props } = renderPalette();
    fireEvent.keyDown(screen.getByRole("combobox"), {
      key: "Escape",
      isComposing: true,
    });
    expect(props.onClose).not.toHaveBeenCalled();
  });
});
