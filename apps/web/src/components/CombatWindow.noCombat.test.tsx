import { render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { describe, expect, it, vi } from "vitest";
import { useMutation, useQuery, useSubscription } from "urql";

import { WindowChromeContext } from "../lib/WindowChromeContext";

// windowCatalog already hides Combat when nothing provides it, so this is the
// belt-and-braces path — a restored layout, a stale deep link. It has to be
// its own file because the resolver runs once at module scope.
vi.mock("@campaignos/plugin-runtime", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("@campaignos/plugin-runtime")>();
  return { ...actual, findCombatPlugin: () => null };
});

vi.mock("urql", async (importOriginal) => {
  const actual = await importOriginal<typeof import("urql")>();
  return {
    ...actual,
    useMutation: vi.fn(),
    useQuery: vi.fn(),
    useSubscription: vi.fn(),
  };
});

vi.mock("react-router-dom", async (importOriginal) => {
  const actual = await importOriginal<typeof import("react-router-dom")>();
  return { ...actual, useParams: () => ({ id: "camp-1" }) };
});

vi.mock("../lib/pluginUI", () => ({
  COMBAT_SCENE_COMPONENTS: {},
  COMBATANT_CARD_COMPONENTS: {},
}));

const idle = { data: undefined, fetching: false, stale: false };

describe("CombatWindow with no combat-capable plugin", () => {
  it("says so instead of rendering a fight it can never drive", async () => {
    vi.mocked(useQuery).mockReturnValue([idle, vi.fn()] as never);
    vi.mocked(useSubscription).mockReturnValue([idle, vi.fn()] as never);
    vi.mocked(useMutation).mockReturnValue([
      { fetching: false, error: undefined, stale: false },
      vi.fn(),
    ] as never);

    const { CombatWindow } = await import("./CombatWindow");
    render(
      <WindowChromeContext.Provider
        value={{
          setLoading: vi.fn(),
          setOnRefresh: vi.fn(),
          setTitleBarAction: vi.fn(),
          setHasUnsavedChanges: vi.fn(),
        }}
      >
        <MemoryRouter>
          <CombatWindow />
        </MemoryRouter>
      </WindowChromeContext.Provider>,
    );

    expect(
      screen.getByText(/no installed game system provides combat/i),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: /start combat/i }),
    ).not.toBeInTheDocument();
  });
});
