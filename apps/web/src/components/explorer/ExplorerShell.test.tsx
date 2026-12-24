import { useState } from "react";
import { fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { FileText, Folder } from "lucide-react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { ExplorerShell } from "./ExplorerShell";
import type { ExplorerShellProps } from "./ExplorerShell";
import type { ExplorerItem, ExplorerNode } from "./explorerTypes";
import { DEFAULT_EXPLORER_SORT } from "../../lib/explorerSort";
import { useCoarsePointer } from "../../hooks/useCoarsePointer";

// The half of this component the Explorer window's own suite cannot reach:
// everything below is gated on the pointer being coarse, and jsdom's
// matchMedia always answers "no". The desktop half is covered through
// ExplorerWindow.test.tsx, which is the right level for it — the tree and
// the grid only exist inside that window.
vi.mock("../../hooks/useCoarsePointer", () => ({
  useCoarsePointer: vi.fn(() => false),
}));

const ROOTS: ExplorerNode[] = [
  {
    id: "campaign",
    label: "Ashmoor",
    icon: Folder,
    count: 4,
    children: [
      { id: "npcs", label: "NPCs", icon: Folder, count: 3, children: [] },
      {
        id: "locations",
        label: "Locations",
        icon: Folder,
        count: 1,
        children: [],
      },
    ],
  },
];

function makeItems(onOpen = vi.fn()): ExplorerItem[] {
  return [
    {
      id: "e1",
      name: "Ser Halric",
      meta: "NPC",
      icon: FileText,
      image: null,
      onOpen,
    },
  ];
}

function baseProps() {
  return {
    roots: ROOTS,
    selectedId: "campaign",
    onSelect: vi.fn(),
    treeLabel: "Campaign folders",
    breadcrumb: [{ id: "campaign", label: "Ashmoor" }],
    collapsed: new Set<string>(),
    onCollapsedChange: vi.fn(),
    items: makeItems(),
    fetching: false,
    loadingMessage: "Loading campaign…",
    emptyMessage: "Nothing here yet.",
    viewMode: "medium" as const,
    onViewModeChange: vi.fn(),
    sort: DEFAULT_EXPLORER_SORT,
    onSortChange: vi.fn(),
    query: "",
    onQueryChange: vi.fn(),
    searchLabel: "Search",
    searchPlaceholder: "Search…",
  };
}

// The shell's view mode and sort are controlled by the window above it (they
// are persisted per user, per campaign and per pointer class), so the tests
// supply the same small controller rather than asserting against a component
// that can no longer change its own mode.
function ControlledShell({
  viewMode: initialViewMode,
  onViewModeChange,
  sort: initialSort,
  onSortChange,
  ...rest
}: ExplorerShellProps) {
  const [viewMode, setViewMode] = useState(initialViewMode);
  const [sort, setSort] = useState(initialSort);
  return (
    <ExplorerShell
      {...rest}
      viewMode={viewMode}
      onViewModeChange={(next) => {
        setViewMode(next);
        onViewModeChange(next);
      }}
      sort={sort}
      onSortChange={(next) => {
        setSort(next);
        onSortChange(next);
      }}
    />
  );
}

function renderShellWithContainer(
  overrides: Partial<Parameters<typeof ExplorerShell>[0]> = {},
) {
  const props = { ...baseProps(), ...overrides };
  return { ...render(<ControlledShell {...props} />), ...props };
}

function renderShell(
  overrides: Partial<Parameters<typeof ExplorerShell>[0]> = {},
) {
  const props = { ...baseProps(), ...overrides };
  render(<ControlledShell {...props} />);
  return props;
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(useCoarsePointer).mockReturnValue(false);
});

describe("ExplorerShell view modes", () => {
  it("offers the four modes side by side on a desktop", () => {
    renderShell();

    const group = screen.getByRole("group", { name: "View" });
    expect(within(group).getAllByRole("button")).toHaveLength(4);
  });

  it("switches the content pane to rows in list mode", async () => {
    const user = userEvent.setup();
    renderShell();

    // The grid tile shows only the name; the list row adds the meta column.
    expect(screen.queryByText("NPC")).not.toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "List" }));

    expect(screen.getByText("NPC")).toBeInTheDocument();
  });

  it("opens an item on click and on Enter, once each", async () => {
    const user = userEvent.setup();
    const onOpen = vi.fn();
    renderShell({ items: makeItems(onOpen) });

    await user.click(screen.getByRole("button", { name: /Ser Halric/ }));
    expect(onOpen).toHaveBeenCalledTimes(1);

    // Once, not twice: a tile used to carry an onKeyDown Enter handler on
    // top of its onClick, and a native button turns Enter into a click by
    // itself.
    screen.getByRole("button", { name: /Ser Halric/ }).focus();
    await user.keyboard("{Enter}");
    expect(onOpen).toHaveBeenCalledTimes(2);
  });

  it("shows the loading message, then the empty one, then the items", () => {
    const { rerender } = render(
      <ExplorerShell
        roots={ROOTS}
        selectedId="campaign"
        onSelect={vi.fn()}
        treeLabel="Campaign folders"
        breadcrumb={[{ id: "campaign", label: "Ashmoor" }]}
        collapsed={new Set<string>()}
        onCollapsedChange={vi.fn()}
        items={[]}
        fetching
        loadingMessage="Loading campaign…"
        emptyMessage="Nothing here yet."
        viewMode="medium"
        onViewModeChange={vi.fn()}
        sort={DEFAULT_EXPLORER_SORT}
        onSortChange={vi.fn()}
        query=""
        onQueryChange={vi.fn()}
        searchLabel="Search"
        searchPlaceholder="Search…"
      />,
    );
    expect(screen.getByText("Loading campaign…")).toBeInTheDocument();

    rerender(
      <ExplorerShell
        roots={ROOTS}
        selectedId="campaign"
        onSelect={vi.fn()}
        treeLabel="Campaign folders"
        breadcrumb={[{ id: "campaign", label: "Ashmoor" }]}
        collapsed={new Set<string>()}
        onCollapsedChange={vi.fn()}
        items={[]}
        fetching={false}
        loadingMessage="Loading campaign…"
        emptyMessage="Nothing here yet."
        viewMode="medium"
        onViewModeChange={vi.fn()}
        sort={DEFAULT_EXPLORER_SORT}
        onSortChange={vi.fn()}
        query=""
        onQueryChange={vi.fn()}
        searchLabel="Search"
        searchPlaceholder="Search…"
      />,
    );
    expect(screen.getByText("Nothing here yet.")).toBeInTheDocument();
  });
});

describe("ExplorerShell keyboard", () => {
  function manyItems(onOpen = vi.fn()): ExplorerItem[] {
    return ["Ser Halric", "Wren Ashgrave", "Goblin King"].map(
      (name, index) => ({
        id: `e${index}`,
        name,
        meta: "NPC",
        icon: FileText,
        image: null,
        onOpen,
      }),
    );
  }

  it("is one tab stop for the whole pane, not one per item", () => {
    render(<ExplorerShell {...baseProps()} items={manyItems()} />);

    // A folder of sixty entities used to be sixty tab stops between the
    // toolbar and anything after the window.
    const tiles = screen
      .getAllByRole("button")
      .filter((button) =>
        /Halric|Ashgrave|Goblin/.test(button.textContent ?? ""),
      );
    expect(tiles).toHaveLength(3);
    expect(tiles.filter((tile) => tile.tabIndex === 0)).toHaveLength(1);
  });

  it("moves from wherever focus actually is, not from the first item", async () => {
    const user = userEvent.setup();
    render(<ExplorerShell {...baseProps()} items={manyItems()} />);

    const tiles = screen
      .getAllByRole("button")
      .filter((button) =>
        /Halric|Ashgrave|Goblin/.test(button.textContent ?? ""),
      );
    tiles[1].focus();
    await user.keyboard("{ArrowRight}");

    expect(document.activeElement).toBe(tiles[2]);
  });

  it("moves between items with the arrow keys in the icon grid", async () => {
    const user = userEvent.setup();
    render(<ExplorerShell {...baseProps()} items={manyItems()} />);

    const tiles = screen
      .getAllByRole("button")
      .filter((button) =>
        /Halric|Ashgrave|Goblin/.test(button.textContent ?? ""),
      );
    tiles[0].focus();
    await user.keyboard("{ArrowRight}");

    expect(document.activeElement).toBe(tiles[1]);
  });

  it("moves with the arrow keys in list view too", async () => {
    const user = userEvent.setup();
    render(
      <ExplorerShell {...baseProps()} viewMode="list" items={manyItems()} />,
    );

    const rows = screen
      .getAllByRole("button")
      .filter((button) =>
        /Halric|Ashgrave|Goblin/.test(button.textContent ?? ""),
      );
    rows[0].focus();
    await user.keyboard("{ArrowDown}");

    expect(document.activeElement).toBe(rows[1]);
  });

  it("titles each item, since the label clamps and then ellipsises", () => {
    render(<ExplorerShell {...baseProps()} items={manyItems()} />);

    expect(screen.getByRole("button", { name: /Ser Halric/ })).toHaveAttribute(
      "title",
      "Ser Halric",
    );
  });
});

describe("ExplorerShell thumbnails", () => {
  it("lazy-loads a thumbnail at the size its box already reserves", () => {
    const { container } = render(
      <ExplorerShell
        {...baseProps()}
        items={[
          {
            id: "e1",
            name: "Ser Halric",
            icon: FileText,
            image: "/uploads/e1/portrait.png",
            onOpen: vi.fn(),
          },
        ]}
      />,
    );

    // A large-icons folder of sixty entities asked for sixty full-size
    // uploads at once. alt="" makes it presentational, so it has no role to
    // query by — the decorative marking is deliberate.
    const image = container.querySelector("img");
    expect(image).toHaveAttribute("loading", "lazy");
    expect(image).toHaveAttribute("decoding", "async");
    expect(image).toHaveAttribute("width", "48");
  });

  it("falls back to the item's glyph when the upload will not load", async () => {
    const { container } = render(
      <ExplorerShell
        {...baseProps()}
        items={[
          {
            id: "e1",
            name: "Ser Halric",
            icon: FileText,
            image: "/uploads/gone.png",
            onOpen: vi.fn(),
          },
        ]}
      />,
    );

    // ExplorerItem.icon is documented as the stand-in for a missing
    // thumbnail; a deleted upload used to get the browser's broken-image
    // glyph instead, which is the case where it was most wanted.
    const image = container.querySelector("img");
    expect(image).not.toBeNull();
    fireEvent.error(image!);

    expect(container.querySelector("img")).toBeNull();
    expect(container.querySelector("svg")).not.toBeNull();
  });
});

describe("ExplorerShell notices", () => {
  it("reports a failed write above the pane, keeping the items", () => {
    render(
      <ExplorerShell
        {...baseProps()}
        items={makeItems()}
        notice="Unable to rename."
      />,
    );

    // The list underneath is still perfectly good — it is the action that
    // failed — so this must not replace it the way a query error does.
    expect(screen.getByRole("alert")).toHaveTextContent("Unable to rename.");
    expect(
      screen.getByRole("button", { name: /Ser Halric/ }),
    ).toBeInTheDocument();
  });

  it("does not right-click a rename field into the row menu", async () => {
    const user = userEvent.setup();
    const onRenameSubmit = vi.fn();
    render(
      <ExplorerShell
        {...baseProps()}
        items={makeItems()}
        renamingId="e1"
        onRenameSubmit={onRenameSubmit}
      />,
    );

    // Right-clicking a text field wants cut/copy/paste; taking that away
    // leaves no mouse path to paste a title.
    const field = screen.getByRole("textbox", { name: /^Rename / });
    const event = new MouseEvent("contextmenu", {
      bubbles: true,
      cancelable: true,
    });
    field.dispatchEvent(event);

    expect(event.defaultPrevented).toBe(false);
    await user.keyboard("{Escape}");
  });
});

describe("ExplorerShell sorting", () => {
  it("renders the mode it is given rather than one of its own", () => {
    renderShell({ viewMode: "list" });

    // The list layout is the one that shows an item's meta column.
    expect(screen.getByText("NPC")).toBeInTheDocument();
  });

  it("reports the picked order up rather than reordering anything itself", async () => {
    const user = userEvent.setup();
    const { onSortChange } = renderShell();

    await user.click(screen.getByRole("button", { name: "Sort" }));
    const options = screen.getAllByRole("menuitemradio");
    expect(
      options.find((option) => option.textContent === "Name (A–Z)"),
    ).toHaveAttribute("aria-checked", "true");

    await user.click(
      screen.getByRole("menuitemradio", { name: "Recently updated" }),
    );

    expect(onSortChange).toHaveBeenCalledWith("updated-desc");
  });

  // Results arrive ranked by relevance and carry an excerpt the grids have
  // nowhere to put, so search takes both controls away rather than leaving
  // one of them able to throw the ranking out.
  it("hides the view and sort controls while results are pinned to list", () => {
    renderShell({ forceListView: true });

    expect(
      screen.queryByRole("group", { name: "View" }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Sort" }),
    ).not.toBeInTheDocument();
  });
});

// On a phone the folder tree is a drawer over the content rather than a
// column beside it — at 375px the column took 35% of the body and left the
// grid two columns of truncated labels.
describe("ExplorerShell on touch", () => {
  beforeEach(() => {
    vi.mocked(useCoarsePointer).mockReturnValue(true);
  });

  it("keeps the folder drawer closed until asked", () => {
    renderShell();

    expect(
      screen.getByRole("button", { name: "Show campaign folders" }),
    ).toHaveAttribute("aria-expanded", "false");
  });

  it("opens and closes the drawer from the toolbar", async () => {
    const user = userEvent.setup();
    renderShell();

    await user.click(
      screen.getByRole("button", { name: "Show campaign folders" }),
    );
    const toggle = screen.getByRole("button", {
      name: "Hide campaign folders",
    });
    expect(toggle).toHaveAttribute("aria-expanded", "true");

    await user.click(toggle);
    expect(
      screen.getByRole("button", { name: "Show campaign folders" }),
    ).toHaveAttribute("aria-expanded", "false");
  });

  // Tapping the content is the gesture people expect to dismiss a drawer,
  // and it stops the grid being operated blind through a half-covering
  // overlay.
  it("closes the drawer when the content behind it is tapped", async () => {
    const user = userEvent.setup();
    const { container } = renderShellWithContainer();

    await user.click(
      screen.getByRole("button", { name: "Show campaign folders" }),
    );

    // The scrim is deliberately not in the accessibility tree — it is a
    // pointer affordance for an action the toolbar toggle already exposes,
    // so it is queried by class rather than by role.
    const scrim = container.querySelector(
      '[aria-hidden="true"][tabindex="-1"]',
    );
    expect(scrim).not.toBeNull();
    await user.click(scrim as Element);

    expect(
      screen.getByRole("button", { name: "Show campaign folders" }),
    ).toHaveAttribute("aria-expanded", "false");
  });

  it("closes the drawer once a folder is picked", async () => {
    const user = userEvent.setup();
    const { onSelect } = renderShell();

    await user.click(
      screen.getByRole("button", { name: "Show campaign folders" }),
    );
    await user.click(screen.getByRole("treeitem", { name: /NPCs/ }));

    expect(onSelect).toHaveBeenCalledWith("npcs");
    expect(
      screen.getByRole("button", { name: "Show campaign folders" }),
    ).toHaveAttribute("aria-expanded", "false");
  });

  // Four 44px buttons would take 176px of a 343px toolbar and leave the
  // search field narrower than its own placeholder.
  it("collapses the view modes behind one trigger", async () => {
    const user = userEvent.setup();
    renderShell();

    expect(
      screen.queryByRole("group", { name: "View" }),
    ).not.toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "View" }));

    // Mutually exclusive, so they announce as radios rather than plain items.
    const options = screen.getAllByRole("menuitemradio");
    expect(options).toHaveLength(4);
    expect(
      options.find((option) => option.textContent === "Medium icons"),
    ).toHaveAttribute("aria-checked", "true");
  });

  it("switches mode from the collapsed menu", async () => {
    const user = userEvent.setup();
    renderShell();

    await user.click(screen.getByRole("button", { name: "View" }));
    await user.click(screen.getByRole("menuitemradio", { name: "List" }));

    // The list layout is the one that shows an item's meta column.
    expect(screen.getByText("NPC")).toBeInTheDocument();
  });
});
