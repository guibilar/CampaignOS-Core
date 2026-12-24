import { render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import { CampaignListSection } from "./CampaignListSection";
import type { CampaignsQuery } from "../gql/graphql";
import { formatDate } from "../lib/timestamps";

// Wrap the real helper so the test can see what it was fed: the bug this
// guards against only shows west of UTC, and the test runner's timezone is
// not something a test file can reliably set.
vi.mock("../lib/timestamps", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../lib/timestamps")>();
  return { ...actual, formatDate: vi.fn(actual.formatDate) };
});

type Campaign = CampaignsQuery["campaigns"][number];

function campaign(overrides: Partial<Campaign> = {}): Campaign {
  return {
    id: "c1",
    name: "The Long Night",
    description: null,
    archivedAt: null,
    disabledWindows: [],
    combatMode: "AUTOMATED",
    combatTurnSeconds: 0,
    requireSheetApproval: false,
    systemId: null,
    lastSessionAt: null,
    theme: null,
    members: [{ userId: "user-1", role: "OWNER" }],
    ...overrides,
  } as Campaign;
}

function renderList(campaigns: Campaign[]) {
  return render(
    <CampaignListSection
      campaigns={campaigns}
      fetching={false}
      currentUserId="user-1"
      onCreate={vi.fn()}
      onEnter={vi.fn()}
      onManage={vi.fn()}
    />,
  );
}

describe("CampaignListSection", () => {
  // lastSessionAt is a calendar day stored as UTC midnight. Formatting the
  // whole timestamp renders the previous day for every viewer west of UTC, so
  // the card has to format the bare yyyy-mm-dd, as SessionsWindow does.
  it("formats the last-played date from its calendar day, not its UTC timestamp", () => {
    renderList([campaign({ lastSessionAt: "2026-06-01T00:00:00.000Z" })]);

    expect(vi.mocked(formatDate)).toHaveBeenCalledWith("2026-06-01");
    expect(
      screen.getByText(new RegExp(`Last played ${formatDate("2026-06-01")}$`)),
    ).toBeInTheDocument();
  });

  it("says so when the campaign has no sessions yet", () => {
    renderList([campaign({ lastSessionAt: null })]);

    expect(screen.getByText(/No sessions yet/)).toBeInTheDocument();
  });

  it("colours the card by the theme the campaign's system actually offers", () => {
    renderList([
      campaign({
        id: "own",
        name: "Own system",
        systemId: "lanternfall",
        theme: { presetKey: "lantern-dusk" } as Campaign["theme"],
      }),
      campaign({
        id: "left-over",
        name: "Left over",
        systemId: null,
        theme: { presetKey: "lantern-dusk" } as Campaign["theme"],
      }),
      campaign({ id: "plain", name: "Plain", theme: null }),
    ]);
    const accent = (name: string) =>
      screen
        .getByRole("heading", { name })
        .closest("li")
        ?.style.getPropertyValue("--card-accent");

    expect(accent("Own system")).toBe("#B8902E");
    // A key from a system the campaign no longer runs shows as the default.
    expect(accent("Left over")).toBe(accent("Plain"));
    expect(accent("Left over")).not.toBe("#B8902E");
  });

  it("labels the viewer's role in words, not as the raw enum", () => {
    renderList([
      campaign({
        members: [{ userId: "user-1", role: "CO_STORYTELLER" }],
      } as Partial<Campaign>),
    ]);

    expect(screen.getByText("Co-Storyteller")).toBeInTheDocument();
    expect(screen.queryByText("CO_STORYTELLER")).toBeNull();
  });
});
