import { act, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useSubscription } from "urql";

import { MobileStatusBar } from "./MobileStatusBar";
import { OnCampaignDiceRolledDocument } from "../gql/graphql";
import type { OnCampaignDiceRolledSubscription } from "../gql/graphql";
import { describeRoll } from "../lib/pluginUI";

vi.mock("urql", async (importOriginal) => {
  const actual = await importOriginal<typeof import("urql")>();
  return { ...actual, useSubscription: vi.fn() };
});

// The real classifier is exercised by lantern-plugin's own rollKinds.test.ts —
// here we only care that MobileStatusBar renders whatever tier it's told,
// independent of any particular plugin's label-encoding format.
vi.mock("../lib/pluginUI", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../lib/pluginUI")>();
  return { ...actual, describeRoll: vi.fn() };
});

type Roll = NonNullable<OnCampaignDiceRolledSubscription["campaignDiceRolled"]>;

const ROLL: Roll = {
  id: "roll-1",
  sessionId: null,
  rollerUserId: "user-1",
  entityId: null,
  label: null,
  kind: null,
  metadataJson: null,
  modifier: 3,
  total: 11,
  createdAt: "2026-07-30T20:00:00.000Z",
  session: null,
  roller: {
    userId: "user-1",
    user: { id: "user-1", displayName: "wren" },
  },
  entity: null,
  groups: [{ sides: 6, count: 2, sign: 1, results: [4, 4] }],
};

function setupSubscription(roll: Roll | undefined = undefined) {
  vi.mocked(useSubscription).mockImplementation(((args: { query: unknown }) => {
    if (args.query === OnCampaignDiceRolledDocument) {
      return [
        {
          data: roll ? { campaignDiceRolled: roll } : undefined,
          fetching: false,
          stale: false,
        },
        vi.fn(),
      ];
    }
    throw new Error("Unexpected subscription in test");
  }) as never);
}

function renderStatusBar(
  overrides: Partial<Parameters<typeof MobileStatusBar>[0]> = {},
) {
  const props = {
    campaignId: "camp-1",
    role: "STORYTELLER" as const,
    ...overrides,
  };
  render(<MobileStatusBar {...props} />);
  return props;
}

beforeEach(() => {
  localStorage.clear();
  delete document.documentElement.dataset.theme;
  setupSubscription(undefined);
  vi.mocked(describeRoll).mockReturnValue(null);
});

describe("MobileStatusBar", () => {
  it("shows the caller's role", () => {
    renderStatusBar({ role: "CO_STORYTELLER" });

    expect(screen.getByText("Co-Storyteller")).toBeInTheDocument();
  });

  it("cycles the theme", async () => {
    const user = userEvent.setup();
    renderStatusBar();

    await user.click(
      screen.getByRole("button", { name: "Theme: following system" }),
    );

    expect(document.documentElement.dataset.theme).toBe("light");
  });

  it("shows the soundboard tray button when the widget reports itself visible", () => {
    renderStatusBar({ soundboardVisible: true, onSoundboardToggle: vi.fn() });

    expect(
      screen.getByRole("button", { name: "Expand soundboard" }),
    ).toBeInTheDocument();
  });

  it("omits the soundboard tray button when the widget reports itself hidden", () => {
    renderStatusBar({
      soundboardVisible: false,
      onSoundboardToggle: vi.fn(),
    });

    expect(
      screen.queryByRole("button", { name: "Expand soundboard" }),
    ).not.toBeInTheDocument();
  });

  it("calls onSoundboardToggle when the soundboard tray button is clicked", async () => {
    const user = userEvent.setup();
    const onSoundboardToggle = vi.fn();
    renderStatusBar({ soundboardVisible: true, onSoundboardToggle });

    await user.click(screen.getByRole("button", { name: "Expand soundboard" }));

    expect(onSoundboardToggle).toHaveBeenCalledTimes(1);
  });

  describe("roll notification", () => {
    beforeEach(() => {
      vi.useFakeTimers({ shouldAdvanceTime: true });
    });

    afterEach(() => {
      vi.useRealTimers();
    });

    it("shows nothing when no roll has arrived", () => {
      renderStatusBar();

      expect(screen.queryByRole("status")).not.toBeInTheDocument();
    });

    it("takes over the bar with the roller, notation and total for a delivered roll", () => {
      setupSubscription(ROLL);
      renderStatusBar();

      const banner = screen.getByRole("status");
      expect(banner).toHaveTextContent("wren");
      expect(banner).toHaveTextContent("2d6+3");
      expect(banner).toHaveTextContent("11");
      expect(banner).toHaveAttribute("data-hidden", "false");
    });

    it("prefers the roll's label as the headline, keeping the notation as detail", () => {
      setupSubscription({ ...ROLL, label: "Keen Eyes" });
      renderStatusBar();

      const banner = screen.getByRole("status");
      expect(banner).toHaveTextContent("Keen Eyes");
      expect(banner).toHaveTextContent("2d6+3");
    });

    it("falls back to Someone when the roller is unknown", () => {
      setupSubscription({ ...ROLL, roller: null });
      renderStatusBar();

      expect(screen.getByRole("status")).toHaveTextContent("Someone");
    });

    it("fades the banner back out after a few seconds", () => {
      setupSubscription(ROLL);
      renderStatusBar();

      expect(screen.getByRole("status")).toHaveAttribute(
        "data-hidden",
        "false",
      );

      act(() => {
        vi.advanceTimersByTime(5000);
      });

      expect(screen.getByRole("status")).toHaveAttribute("data-hidden", "true");
    });
  });

  // A tap on the banner used to count as a tap on the bar and open the dice
  // drawer — in a busy fight, every tap meant for the timer pill did that.
  describe("roll banner tap", () => {
    it("dismisses the banner without reaching the bar's own click handler", () => {
      setupSubscription(ROLL);
      const onBarClick = vi.fn();
      // The shell's status-bar handle is a React onClick wrapper, same as here.
      render(
        // eslint-disable-next-line jsx-a11y/click-events-have-key-events, jsx-a11y/no-static-element-interactions -- stands in for MobileDesktop's pointer-only handle
        <div onClick={onBarClick}>
          <MobileStatusBar campaignId="camp-1" role="STORYTELLER" />
        </div>,
      );
      const banner = screen.getByRole("status");

      act(() => {
        banner.click();
      });

      expect(banner).toHaveAttribute("data-hidden", "true");
      expect(onBarClick).not.toHaveBeenCalled();
    });

    it("makes the covered controls inert while the banner shows", () => {
      setupSubscription(ROLL);
      renderStatusBar();

      const themeButton = screen.getByRole("button", {
        hidden: true,
        name: /theme/i,
      });
      expect(themeButton.closest("[inert]")).not.toBeNull();
    });
  });

  describe("roll outcome", () => {
    it("stays neutral (no outcome background) for a roll with no recognized outcome", () => {
      setupSubscription(ROLL);
      renderStatusBar();

      const banner = screen.getByRole("status");
      expect(banner).not.toHaveAttribute("data-outcome");
    });

    it.each(["critical", "success", "failure", "fumble"] as const)(
      "colors the banner and labels a %s outcome",
      (tier) => {
        vi.mocked(describeRoll).mockReturnValue({
          kind: "lanternfall:skillCheck",
          metadata: {},
          description: { tier, summary: "Keen Eyes" },
        });
        setupSubscription({
          ...ROLL,
          entity: { id: "ent-1", name: "Wren Ashgrave", type: "Wayfarer" },
        });
        renderStatusBar();

        const banner = screen.getByRole("status");
        expect(banner).toHaveAttribute("data-outcome", tier);
      },
    );

    // The regression that motivated roll kinds: a roll the surface couldn't
    // read used to print whatever was in `label`, which for a plugin roll was
    // an encoded payload.
    it("shows the kind's summary rather than the roll's own note", () => {
      vi.mocked(describeRoll).mockReturnValue({
        kind: "lanternfall:skillCheck",
        metadata: {},
        description: { tier: "success", summary: "Keen Eyes" },
      });
      setupSubscription({
        ...ROLL,
        label: "lanternSkillCheck:{...opaque...}",
        kind: null,
        metadataJson: null,
        entity: { id: "ent-1", name: "Wren Ashgrave", type: "Wayfarer" },
      });
      renderStatusBar();

      const banner = screen.getByRole("status");
      expect(banner).toHaveTextContent("Keen Eyes");
      expect(banner).not.toHaveTextContent("lanternSkillCheck");
    });

    it("passes the roll itself to describeRoll", () => {
      setupSubscription({
        ...ROLL,
        label: "Keen Eyes",
        kind: null,
        metadataJson: null,
        entity: { id: "ent-1", name: "Wren Ashgrave", type: "Wayfarer" },
      });
      renderStatusBar();

      expect(describeRoll).toHaveBeenCalledWith(
        expect.objectContaining({
          label: "Keen Eyes",
          kind: null,
          metadataJson: null,
          modifier: ROLL.modifier,
          total: ROLL.total,
          groups: ROLL.groups,
        }),
        undefined,
      );
    });

    it("forwards the campaign's declared system when reading a roll", () => {
      setupSubscription({
        ...ROLL,
        label: "Keen Eyes",
        kind: null,
        metadataJson: null,
        entity: { id: "ent-1", name: "Wren Ashgrave", type: "Wayfarer" },
      });
      renderStatusBar({ systemId: "lanternfall" });

      expect(describeRoll).toHaveBeenCalledWith(
        expect.anything(),
        "lanternfall",
      );
    });
  });
});
