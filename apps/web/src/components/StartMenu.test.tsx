import { fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { useMutation, useQuery } from "urql";

const navigateMock = vi.fn();
vi.mock("react-router-dom", async (importOriginal) => {
  const actual = await importOriginal<typeof import("react-router-dom")>();
  return { ...actual, useNavigate: () => navigateMock };
});

import { StartMenu } from "./StartMenu";
import { useDesktopWindows } from "../lib/DesktopWindowsContext";
import { createDesktopWindowsStub } from "../lib/desktopWindowsStub";
import { EntitiesDocument } from "../gql/graphql";
import type { CampaignRole } from "../gql/graphql";

vi.mock("urql", async (importOriginal) => {
  const actual = await importOriginal<typeof import("urql")>();
  return { ...actual, useQuery: vi.fn(), useMutation: vi.fn() };
});

vi.mock("../lib/DesktopWindowsContext", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("../lib/DesktopWindowsContext")>();
  return { ...actual, useDesktopWindows: vi.fn() };
});

const ENTITIES = [
  { id: "e1", name: "Wren Ashgrave", type: "PC", category: "CHARACTER" },
  { id: "e2", name: "House Marek", type: "FACTION", category: "ORGANIZATION" },
  { id: "e3", name: "Kestrel Hall", type: "PC", category: "LOCATION" },
];

const LAYOUT = {
  sessions: { x: 0, y: 0, width: 300, height: 200, hidden: false, z: 2 },
  timeline: { x: 0, y: 0, width: 300, height: 200, hidden: true, z: 1 },
  notes: { x: 0, y: 0, width: 300, height: 200, hidden: true, z: 1 },
  members: { x: 0, y: 0, width: 300, height: 200, hidden: true, z: 1 },
  maps: { x: 0, y: 0, width: 300, height: 200, hidden: true, z: 1 },
  relationships: { x: 0, y: 0, width: 300, height: 200, hidden: true, z: 1 },
};

vi.mocked(useMutation).mockImplementation((() => [
  { fetching: false, stale: false },
  vi.fn(),
]) as never);

function mockEntities(entities = ENTITIES) {
  vi.mocked(useQuery).mockImplementation(((args: { query: unknown }) => {
    if (args.query === EntitiesDocument) {
      return [{ data: { entities }, fetching: false, stale: false }, vi.fn()];
    }
    return [{ data: undefined, fetching: false, stale: false }, vi.fn()];
  }) as never);
}

function renderMenu({
  role = "OWNER" as CampaignRole | undefined,
  onClose = vi.fn(),
  windows = {},
  disabledWindows = [] as string[],
  hasUnsavedChanges = false,
} = {}) {
  vi.mocked(useDesktopWindows).mockReturnValue(
    createDesktopWindowsStub({ layout: LAYOUT, ...windows }),
  );
  render(
    <MemoryRouter>
      <StartMenu
        campaignId="camp-1"
        campaignName="The Ashen Compact"
        role={role}
        userDisplayName="me@example.com"
        onClose={onClose}
        disabledWindows={disabledWindows}
        hasUnsavedChanges={hasUnsavedChanges}
      />
    </MemoryRouter>,
  );
  return { onClose };
}

beforeEach(() => {
  vi.clearAllMocks();
  navigateMock.mockClear();
  mockEntities();
});

describe("StartMenu", () => {
  it("focuses the search box when it opens", () => {
    renderMenu();

    expect(
      screen.getByRole("searchbox", { name: "Search windows and entities" }),
    ).toHaveFocus();
  });

  it("lists the windows the role can see", () => {
    renderMenu({ role: "PLAYER" });

    expect(
      screen.getByRole("button", { name: "Sessions" }),
    ).toBeInTheDocument();
    // Members is Storyteller-tier only, per the window catalog.
    expect(
      screen.queryByRole("button", { name: "Members" }),
    ).not.toBeInTheDocument();
  });

  it("opens a closed window and closes itself", async () => {
    const user = userEvent.setup();
    const toggle = vi.fn();
    const { onClose } = renderMenu({ windows: { toggle } });

    await user.click(screen.getByRole("button", { name: "Timeline" }));

    expect(toggle).toHaveBeenCalledWith("timeline");
    expect(onClose).toHaveBeenCalled();
  });

  // Clicking a window that is already up should raise it, not close it —
  // toggle would hide it, which is the opposite of what the menu offers.
  it("raises an already-open window instead of toggling it", async () => {
    const user = userEvent.setup();
    const toggle = vi.fn();
    const bringToFront = vi.fn();
    const focusWindow = vi.fn();
    renderMenu({ windows: { toggle, bringToFront, focusWindow } });

    await user.click(screen.getByRole("button", { name: "Sessions" }));

    expect(bringToFront).toHaveBeenCalledWith("sessions");
    expect(toggle).not.toHaveBeenCalled();
    // A raise only changes z; focus moves in too, as from a desktop icon.
    expect(focusWindow).toHaveBeenCalledWith("sessions");
  });

  it("does not focus-move for a closed window it opens (the open does that)", async () => {
    const user = userEvent.setup();
    const focusWindow = vi.fn();
    renderMenu({ windows: { focusWindow } });

    await user.click(screen.getByRole("button", { name: "Timeline" }));

    expect(focusWindow).not.toHaveBeenCalled();
  });

  it("restores a minimized window rather than raising it", async () => {
    const user = userEvent.setup();
    const restoreWindow = vi.fn();
    const focusWindow = vi.fn();
    renderMenu({
      windows: {
        restoreWindow,
        focusWindow,
        layout: {
          ...LAYOUT,
          sessions: { ...LAYOUT.sessions, minimized: true },
        },
      },
    });

    await user.click(screen.getByRole("button", { name: "Sessions" }));

    expect(restoreWindow).toHaveBeenCalledWith("sessions");
    expect(focusWindow).toHaveBeenCalledWith("sessions");
  });

  it("groups entities by type and collapses a group", async () => {
    const user = userEvent.setup();
    renderMenu();

    expect(screen.getByRole("button", { name: /PC · 2/ })).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Wren Ashgrave" }),
    ).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: /PC · 2/ }));

    expect(
      screen.queryByRole("button", { name: "Wren Ashgrave" }),
    ).not.toBeInTheDocument();
  });

  // The cap meant for search results used to apply to browsing too, so a
  // campaign's 21st entity was nowhere in the menu.
  it("lists every entity while browsing, not just the first twenty", () => {
    mockEntities(
      Array.from({ length: 25 }, (_, i) => ({
        id: `npc-${i}`,
        name: `Villager ${i + 1}`,
        type: "NPC",
        category: "CHARACTER",
      })),
    );
    renderMenu();

    expect(
      screen.getByRole("button", { name: /NPC · 25/ }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Villager 25" }),
    ).toBeInTheDocument();
  });

  it("filters windows and entities as you type", async () => {
    const user = userEvent.setup();
    renderMenu();

    await user.type(
      screen.getByRole("searchbox", { name: "Search windows and entities" }),
      "marek",
    );

    expect(
      screen.getByRole("button", { name: /House Marek/ }),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Wren Ashgrave" }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Sessions" }),
    ).not.toBeInTheDocument();
  });

  it("shows recently opened entities above the full list", () => {
    renderMenu({ windows: { recentIds: ["e2"] } });

    const menu = screen.getByRole("dialog", { name: "Start menu" });
    expect(within(menu).getByText("Recent")).toBeInTheDocument();
    expect(
      within(menu).getAllByRole("button", { name: /House Marek/ }).length,
    ).toBeGreaterThan(1);
  });

  // New Entity is writer-only, but notes are CREATE_NOTE, which a Player
  // holds — they used to be able to create one only from Explorer.
  it("offers a Player New Note but not New Entity", () => {
    renderMenu({ role: "PLAYER" });

    expect(
      screen.queryByRole("button", { name: "New Entity" }),
    ).not.toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "New Note" }),
    ).toBeInTheDocument();
  });

  it("drops New Note when the campaign has notes switched off", () => {
    renderMenu({ disabledWindows: ["notes"] });

    expect(
      screen.queryByRole("button", { name: "New Note" }),
    ).not.toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "New Entity" }),
    ).toBeInTheDocument();
  });

  // Saving used to be a window.prompt right here; naming, overwrite
  // confirmation, renaming and deleting now all live in the Layouts window,
  // so the menu item's whole job is to open it.
  it("opens the layouts window instead of prompting for a name", async () => {
    const user = userEvent.setup();
    const openWindow = vi.fn();
    const savePreset = vi.fn();
    const prompt = vi.spyOn(window, "prompt");
    renderMenu({ windows: { openWindow, savePreset } });

    await user.click(
      screen.getByRole("button", { name: "Save current layout…" }),
    );

    expect(openWindow).toHaveBeenCalledWith(
      expect.objectContaining({ id: "layout-presets:main", title: "Layouts" }),
    );
    expect(prompt).not.toHaveBeenCalled();
    expect(savePreset).not.toHaveBeenCalled();
  });

  it("applies a saved preset", async () => {
    const user = userEvent.setup();
    const applyPreset = vi.fn();
    renderMenu({
      windows: { applyPreset, presets: { "Session Prep": LAYOUT } },
    });

    await user.click(screen.getByRole("button", { name: "Session Prep" }));

    expect(applyPreset).toHaveBeenCalledWith("Session Prep");
  });

  it("closes on an outside press even when the target stops propagation", () => {
    const { onClose } = renderMenu();
    const outside = document.createElement("button");
    outside.addEventListener("pointerdown", (event) => event.stopPropagation());
    document.body.appendChild(outside);
    try {
      fireEvent.pointerDown(outside);
      expect(onClose).toHaveBeenCalled();
    } finally {
      outside.remove();
    }
  });

  it("closes on Escape", async () => {
    const user = userEvent.setup();
    const { onClose } = renderMenu();

    await user.keyboard("{Escape}");

    expect(onClose).toHaveBeenCalled();
  });

  it("navigates back to the dashboard", async () => {
    const user = userEvent.setup();
    const { onClose } = renderMenu();

    await user.click(screen.getByRole("button", { name: "Dashboard" }));

    expect(navigateMock).toHaveBeenCalledWith("/dashboard");
    expect(onClose).toHaveBeenCalled();
  });

  // Leaving the campaign route unmounts every window, so a draft would be
  // dropped without a word.
  describe("with a window holding unsaved work", () => {
    it.each([
      ["Dashboard", "/dashboard"],
      ["Account", "/account"],
    ])("asks before %s, and stays on cancel", async (name) => {
      const confirm = vi.spyOn(window, "confirm").mockReturnValue(false);
      const user = userEvent.setup();
      const { onClose } = renderMenu({ hasUnsavedChanges: true });

      await user.click(screen.getByRole("button", { name }));

      expect(confirm).toHaveBeenCalledWith(
        "Leave this campaign? Unsaved changes will be lost.",
      );
      expect(navigateMock).not.toHaveBeenCalled();
      expect(onClose).not.toHaveBeenCalled();
      confirm.mockRestore();
    });

    it.each([
      ["Dashboard", "/dashboard"],
      ["Account", "/account"],
    ])("goes to %s once confirmed", async (name, path) => {
      const confirm = vi.spyOn(window, "confirm").mockReturnValue(true);
      const user = userEvent.setup();
      renderMenu({ hasUnsavedChanges: true });

      await user.click(screen.getByRole("button", { name }));

      expect(navigateMock).toHaveBeenCalledWith(path);
      confirm.mockRestore();
    });

    it("does not ask when nothing is unsaved", async () => {
      const confirm = vi.spyOn(window, "confirm");
      const user = userEvent.setup();
      renderMenu();

      await user.click(screen.getByRole("button", { name: "Account" }));

      expect(confirm).not.toHaveBeenCalled();
      expect(navigateMock).toHaveBeenCalledWith("/account");
      confirm.mockRestore();
    });
  });

  it("logs out and hard-navigates to login", async () => {
    // jsdom's location.assign is a non-configurable stub that throws; swap the
    // whole location for a plain object carrying a mock assign.
    const realLocation = window.location;
    const assignMock = vi.fn();
    Object.defineProperty(window, "location", {
      configurable: true,
      value: { ...realLocation, assign: assignMock },
    });
    const user = userEvent.setup();
    const logout = vi.fn().mockResolvedValue({});
    vi.mocked(useMutation).mockImplementation((() => [
      { fetching: false, stale: false },
      logout,
    ]) as never);
    const { onClose } = renderMenu();

    await user.click(screen.getByRole("button", { name: "Log out" }));

    expect(logout).toHaveBeenCalledWith({});
    // Full-page load (fresh urql cache) instead of an in-SPA navigate.
    expect(assignMock).toHaveBeenCalledWith("/login");
    expect(onClose).toHaveBeenCalled();

    Object.defineProperty(window, "location", {
      configurable: true,
      value: realLocation,
    });
  });

  it("stays open and says so when the logout fails", async () => {
    const realLocation = window.location;
    const assignMock = vi.fn();
    Object.defineProperty(window, "location", {
      configurable: true,
      value: { ...realLocation, assign: assignMock },
    });
    const user = userEvent.setup();
    const logout = vi
      .fn()
      .mockResolvedValue({ error: new Error("[Network] Failed to fetch") });
    vi.mocked(useMutation).mockImplementation((() => [
      { fetching: false, stale: false },
      logout,
    ]) as never);
    const { onClose } = renderMenu();

    await user.click(screen.getByRole("button", { name: "Log out" }));

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Couldn't sign out. Try again.",
    );
    expect(assignMock).not.toHaveBeenCalled();
    expect(onClose).not.toHaveBeenCalled();

    Object.defineProperty(window, "location", {
      configurable: true,
      value: realLocation,
    });
  });
});
