import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { useMutation, useQuery } from "urql";

import { DEFAULT_THEME_PRESET_KEY } from "@campaignos/ui";

import {
  cssUrl,
  resolveThemePresetKey,
  resolveTimerSoundKey,
  useCampaignTheme,
} from "./useCampaignTheme";
import { ALL_THEME_PRESETS } from "../lib/themePresets";
import { ALL_TIMER_SOUND_STYLES } from "../lib/timerSoundStyles";
import { useWorkspaceStateSync } from "./useWorkspaceStateSync";
import { markLocalWorkspaceWrite } from "../lib/workspaceClock";
import {
  CampaignThemeDocument,
  MyWorkspaceStateDocument,
} from "../gql/graphql";

vi.mock("urql", async (importOriginal) => {
  const actual = await importOriginal<typeof import("urql")>();
  return { ...actual, useQuery: vi.fn(), useMutation: vi.fn() };
});

function TestComponent() {
  const campaignTheme = useCampaignTheme("camp-1");
  useWorkspaceStateSync("camp-1", {
    layout: {},
    recentIds: [],
    theme: campaignTheme.override,
    presets: {},
    preferences: {},
    hydrateFromServer: (_layout, _recentIds, theme) => {
      if (theme !== undefined) {
        campaignTheme.hydrateFromServer(theme);
      }
    },
  });

  return (
    <div>
      <span data-testid="effective">{campaignTheme.effectivePresetKey}</span>
      <button
        onClick={() => campaignTheme.setOverride({ presetKey: "midnight" })}
      >
        pick midnight
      </button>
    </div>
  );
}

describe("useCampaignTheme + useWorkspaceStateSync integration", () => {
  beforeEach(() => {
    localStorage.clear();
  });

  // A mount-time layout prune stamps a local write before the workspace
  // query lands, so the sync skips hydration as stale. Every other field
  // reloads from localStorage; the override has to as well, or it comes up
  // null and the next save erases it on the server.
  it("keeps the personal override across a reload whose hydration is skipped", async () => {
    vi.mocked(useQuery).mockImplementation(((args: { query: unknown }) => {
      if (args.query === CampaignThemeDocument) {
        return [
          {
            data: {
              campaignTheme: {
                campaignId: "camp-1",
                presetKey: "default",
                backgroundImage: null,
                updatedAt: "now",
              },
            },
            fetching: false,
            stale: false,
          },
          vi.fn(),
        ];
      }
      return [
        {
          data: {
            myWorkspaceState: {
              layout: "{}",
              recentEntityIds: "[]",
              theme: JSON.stringify({ presetKey: "midnight" }),
              updatedAt: new Date(Date.now() - 3600_000).toISOString(),
            },
          },
          fetching: false,
          stale: false,
        },
        vi.fn(),
      ];
    }) as never);
    vi.mocked(useMutation).mockImplementation((() => [
      { fetching: false },
      vi.fn().mockResolvedValue({ data: {} }),
    ]) as never);

    const user = userEvent.setup();
    const session = render(<TestComponent />);
    await user.click(screen.getByText("pick midnight"));
    session.unmount();

    // Reload: something stamps a local write before the query resolves.
    markLocalWorkspaceWrite("camp-1", "layout");
    render(<TestComponent />);

    expect(screen.getByTestId("effective").textContent).toBe("midnight");
  });

  it("keeps a fresh click after workspace state has already settled (post-mount)", async () => {
    vi.mocked(useQuery).mockImplementation(((args: { query: unknown }) => {
      if (args.query === CampaignThemeDocument) {
        return [
          {
            data: {
              campaignTheme: {
                campaignId: "camp-1",
                presetKey: "default",
                backgroundImage: null,
                updatedAt: "now",
              },
            },
            fetching: false,
            stale: false,
          },
          vi.fn(),
        ];
      }
      if (args.query === MyWorkspaceStateDocument) {
        return [
          { data: { myWorkspaceState: null }, fetching: false, stale: false },
          vi.fn(),
        ];
      }
      throw new Error("unexpected query");
    }) as never);
    // Real urql mutate functions always return a Promise<OperationResult> —
    // useWorkspaceStateSync chains .then() off it (KAN-183).
    vi.mocked(useMutation).mockImplementation((() => [
      { fetching: false },
      vi.fn().mockResolvedValue({ data: {} }),
    ]) as never);

    render(<TestComponent />);
    const user = userEvent.setup();
    await user.click(screen.getByText("pick midnight"));

    expect(screen.getByTestId("effective").textContent).toBe("midnight");
    expect(document.documentElement.dataset.preset).toBe("midnight");
  });

  it("does not mark the theme when the same override is picked again", async () => {
    vi.mocked(useQuery).mockImplementation(((args: { query: unknown }) => {
      if (args.query === CampaignThemeDocument) {
        return [
          { data: { campaignTheme: null }, fetching: false, stale: false },
          vi.fn(),
        ];
      }
      return [
        { data: { myWorkspaceState: null }, fetching: false, stale: false },
        vi.fn(),
      ];
    }) as never);
    vi.mocked(useMutation).mockImplementation((() => [
      { fetching: false },
      vi.fn().mockResolvedValue({ data: {} }),
    ]) as never);
    const { readLocalWorkspaceWrite } = await import("../lib/workspaceClock");

    render(<TestComponent />);
    const user = userEvent.setup();
    await user.click(screen.getByText("pick midnight"));
    localStorage.removeItem("campaignos:desktop:camp-1:dirty");
    await user.click(screen.getByText("pick midnight"));

    expect(readLocalWorkspaceWrite("camp-1")?.theme).toBeUndefined();
  });

  it("REPRO: a click racing the initial workspace hydration gets clobbered", async () => {
    vi.mocked(useQuery).mockImplementation(((args: { query: unknown }) => {
      if (args.query === CampaignThemeDocument) {
        return [
          {
            data: {
              campaignTheme: {
                campaignId: "camp-1",
                presetKey: "default",
                backgroundImage: null,
                updatedAt: "now",
              },
            },
            fetching: false,
            stale: false,
          },
          vi.fn(),
        ];
      }
      if (args.query === MyWorkspaceStateDocument) {
        // Simulate the query still being in flight on first renders.
        return [{ data: undefined, fetching: true, stale: false }, vi.fn()];
      }
      throw new Error("unexpected query");
    }) as never);
    // Real urql mutate functions always return a Promise<OperationResult> —
    // useWorkspaceStateSync chains .then() off it (KAN-183).
    vi.mocked(useMutation).mockImplementation((() => [
      { fetching: false },
      vi.fn().mockResolvedValue({ data: {} }),
    ]) as never);

    const { rerender } = render(<TestComponent />);
    const user = userEvent.setup();
    await user.click(screen.getByText("pick midnight"));
    expect(document.documentElement.dataset.preset).toBe("midnight");

    // Now the workspace query resolves with old server data (null theme) —
    // simulating it landing just after the user's click.
    vi.mocked(useQuery).mockImplementation(((args: { query: unknown }) => {
      if (args.query === CampaignThemeDocument) {
        return [
          {
            data: {
              campaignTheme: {
                campaignId: "camp-1",
                presetKey: "default",
                backgroundImage: null,
                updatedAt: "now",
              },
            },
            fetching: false,
            stale: false,
          },
          vi.fn(),
        ];
      }
      if (args.query === MyWorkspaceStateDocument) {
        return [
          {
            data: {
              myWorkspaceState: {
                layout: "{}",
                recentEntityIds: "[]",
                theme: null,
                updatedAt: new Date(Date.now() - 3600_000).toISOString(),
              },
            },
            fetching: false,
            stale: false,
          },
          vi.fn(),
        ];
      }
      throw new Error("unexpected query");
    }) as never);
    rerender(<TestComponent />);

    console.log(
      "AFTER LATE HYDRATION:",
      document.documentElement.dataset.preset,
    );
    expect(document.documentElement.dataset.preset).toBe("midnight");
  });

  it("applies a background image as a quoted, escaped CSS url that can't break out", () => {
    // A crafted upload path with a stray `"` + `)` + `;` that, interpolated
    // raw into `url(...)`, would terminate the declaration and inject its own.
    const malicious = '/uploads/a.png");background:red;--x:url(evil';
    vi.mocked(useQuery).mockImplementation(((args: { query: unknown }) => {
      if (args.query === CampaignThemeDocument) {
        return [
          {
            data: {
              campaignTheme: {
                campaignId: "camp-1",
                presetKey: "default",
                backgroundImage: { url: malicious },
                updatedAt: "now",
              },
            },
            fetching: false,
            stale: false,
          },
          vi.fn(),
        ];
      }
      if (args.query === MyWorkspaceStateDocument) {
        return [
          { data: { myWorkspaceState: null }, fetching: false, stale: false },
          vi.fn(),
        ];
      }
      throw new Error("unexpected query");
    }) as never);
    vi.mocked(useMutation).mockImplementation((() => [
      { fetching: false },
      vi.fn().mockResolvedValue({ data: {} }),
    ]) as never);

    render(<TestComponent />);

    const value =
      document.documentElement.style.getPropertyValue("--desktop-bg-image");
    // Emitted as a double-quoted url() with the injected quote escaped, so the
    // string never terminates early and the trailing `)`/`;` stay inert.
    expect(value.startsWith('url("')).toBe(true);
    expect(value.endsWith('")')).toBe(true);
    // The injected quote is escaped (`\"`), so its `);` stays inside the
    // string rather than terminating the declaration.
    expect(value).toContain('\\");background');
    // The only unescaped `"` are the wrapping quotes: strip the escaped ones
    // and exactly the opening + closing quote remain.
    const bareQuotes = value.replace(/\\"/g, "").match(/"/g) ?? [];
    expect(bareQuotes).toHaveLength(2);
  });

  // resolveUploadUrl refuses anything that isn't an uploads path, and the
  // desktop background must then have no image at all — `url("")` would still
  // be a declaration, and the point of refusing is that no request leaves the
  // browser for a host the campaign's theme author chose.
  it("sets no background image at all for an off-origin url", () => {
    vi.mocked(useQuery).mockImplementation(((args: { query: unknown }) => {
      if (args.query === CampaignThemeDocument) {
        return [
          {
            data: {
              campaignTheme: {
                campaignId: "camp-1",
                presetKey: "default",
                backgroundImage: { url: "https://attacker.tld/px.gif" },
                updatedAt: "now",
              },
            },
            fetching: false,
            stale: false,
          },
          vi.fn(),
        ];
      }
      if (args.query === MyWorkspaceStateDocument) {
        return [
          { data: { myWorkspaceState: null }, fetching: false, stale: false },
          vi.fn(),
        ];
      }
      throw new Error("unexpected query");
    }) as never);
    vi.mocked(useMutation).mockImplementation((() => [
      { fetching: false },
      vi.fn().mockResolvedValue({ data: {} }),
    ]) as never);

    render(<TestComponent />);

    expect(
      document.documentElement.style.getPropertyValue("--desktop-bg-image"),
    ).toBe("");
    expect(document.documentElement.style.cssText).not.toContain(
      "attacker.tld",
    );
  });
});

describe("cssUrl", () => {
  it("wraps an ordinary url in a double-quoted url()", () => {
    expect(cssUrl("https://host/uploads/a.png")).toBe(
      'url("https://host/uploads/a.png")',
    );
  });

  it("escapes double quotes so the string can't terminate early", () => {
    expect(cssUrl('a.png");background:red')).toBe(
      'url("a.png\\");background:red")',
    );
  });

  it("escapes backslashes", () => {
    expect(cssUrl("a\\b.png")).toBe('url("a\\\\b.png")');
  });

  it("escapes newlines, which are invalid raw inside a CSS string", () => {
    expect(cssUrl("a\nb")).toBe('url("a\\A b")');
  });

  it("leaves inert parens and semicolons untouched inside the quotes", () => {
    expect(cssUrl("a(b);c")).toBe('url("a(b);c")');
  });
});

describe("resolveThemePresetKey", () => {
  // Found rather than named, so the test doesn't hardcode a plugin.
  const pluginTheme = ALL_THEME_PRESETS.find((preset) => preset.pluginId);

  it("has a plugin theme to test against", () => {
    expect(pluginTheme).toBeDefined();
  });

  it("applies a plugin theme in a campaign of that plugin's system", () => {
    expect(
      resolveThemePresetKey([pluginTheme?.key], pluginTheme?.pluginId),
    ).toBe(pluginTheme?.key);
  });

  it("skips a personal override from another system and falls back to the campaign default", () => {
    expect(
      resolveThemePresetKey(
        [pluginTheme?.key, "midnight"],
        "some-other-system",
      ),
    ).toBe("midnight");
  });

  it("falls back to the built-in default when the campaign default belongs to another system too", () => {
    expect(
      resolveThemePresetKey([pluginTheme?.key, pluginTheme?.key], null),
    ).toBe(DEFAULT_THEME_PRESET_KEY);
  });

  it("drops an unknown key once the system is known", () => {
    expect(resolveThemePresetKey(["removed-plugin-theme"], null)).toBe(
      DEFAULT_THEME_PRESET_KEY,
    );
  });

  it("filters nothing while the campaign is still loading", () => {
    expect(resolveThemePresetKey([pluginTheme?.key], undefined)).toBe(
      pluginTheme?.key,
    );
  });
});

describe("resolveTimerSoundKey", () => {
  // Found rather than named, so the test doesn't hardcode a plugin.
  const pluginPack = ALL_TIMER_SOUND_STYLES.find((style) => style.pluginId);

  it("has a plugin pack to test against", () => {
    expect(pluginPack).toBeDefined();
  });

  it("plays a plugin pack in a campaign of that plugin's system", () => {
    expect(resolveTimerSoundKey(pluginPack?.key, pluginPack?.pluginId)).toBe(
      pluginPack?.key,
    );
  });

  it("falls back to the default once the campaign is on another system", () => {
    expect(resolveTimerSoundKey(pluginPack?.key, "some-other-system")).toBe(
      "default",
    );
    expect(resolveTimerSoundKey(pluginPack?.key, null)).toBe("default");
  });

  it("falls back for an unknown or missing key", () => {
    expect(resolveTimerSoundKey("removed-pack", null)).toBe("default");
    expect(resolveTimerSoundKey(null, null)).toBe("default");
  });

  it("filters nothing while the campaign is still loading", () => {
    expect(resolveTimerSoundKey(pluginPack?.key, undefined)).toBe(
      pluginPack?.key,
    );
  });
});

describe("useCampaignTheme's first paint", () => {
  beforeEach(() => {
    localStorage.clear();
  });

  function ThemeProbe({ systemId }: { systemId?: string | null }) {
    const theme = useCampaignTheme("camp-1", systemId);
    return <span data-testid="effective">{theme.effectivePresetKey}</span>;
  }

  function mockTheme(presetKey: string | undefined) {
    vi.mocked(useQuery).mockImplementation((() => [
      {
        data:
          presetKey === undefined
            ? undefined
            : {
                campaignTheme: {
                  campaignId: "camp-1",
                  presetKey,
                  backgroundImage: null,
                  updatedAt: "now",
                },
              },
        fetching: presetKey === undefined,
        stale: false,
      },
      vi.fn(),
    ]) as never);
  }

  // Every load used to paint the built-in default first and the campaign's
  // own preset only once the query answered.
  it("wears the preset this campaign last resolved to while the query is in flight", () => {
    mockTheme("midnight");
    const first = render(<ThemeProbe systemId={null} />);
    expect(screen.getByTestId("effective").textContent).toBe("midnight");
    first.unmount();

    mockTheme(undefined);
    render(<ThemeProbe />);

    expect(screen.getByTestId("effective").textContent).toBe("midnight");
    expect(document.documentElement.dataset.preset).toBe("midnight");
  });

  it("lets the answer correct the cached preset", () => {
    localStorage.setItem("campaignos:theme-last-preset:camp-1", "midnight");
    mockTheme("forest");

    render(<ThemeProbe systemId={null} />);

    expect(screen.getByTestId("effective").textContent).toBe("forest");
    expect(localStorage.getItem("campaignos:theme-last-preset:camp-1")).toBe(
      "forest",
    );
  });
});
