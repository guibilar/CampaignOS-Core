import { describe, expect, it, vi } from "vitest";
import {
  DiceRoll,
  type DiceRollPage,
  type DiceRollRepository,
  encodeDiceRollCursor,
  ValidationError,
} from "@campaignos/domain";
import { DiceRollService } from "./DiceRollService";

// The visibility-filtered read: the scan itself is specified in
// shared/visibleFeedScan.test.ts; these pin what the dice service feeds it —
// the reads, the cursors, the clamp and the visibility port.

let clock = Date.parse("2024-06-01T12:00:00.000Z");

// Pinned, strictly descending createdAt, so cursors can be asserted exactly.
function makeRoll(label: string) {
  const roll = DiceRoll.roll({
    campaignId: "campaign-1",
    sessionId: null,
    rollerUserId: "roller-1",
    label,
    groups: [{ sides: 10, count: 1 }],
  });
  clock -= 1000;
  Object.defineProperty(roll, "CreatedAt", {
    value: new Date(clock),
    configurable: true,
  });
  return roll;
}

const shown = () => makeRoll("shown");
const hidden = () => makeRoll("hidden");
const many = (make: () => DiceRoll, count: number) =>
  Array.from({ length: count }, make);

const canView = async (roll: DiceRoll) => roll.Label === "shown";
const positionOf = (roll: DiceRoll) => ({
  createdAt: roll.CreatedAt,
  id: roll.Id.toString(),
});

function makeService(pages: DiceRollPage[]) {
  const findByCampaignPage = vi.fn<() => Promise<DiceRollPage>>();
  for (const page of pages) {
    findByCampaignPage.mockResolvedValueOnce(page);
  }
  findByCampaignPage.mockResolvedValue({ rolls: [], hasMore: false });
  const service = new DiceRollService(
    { findByCampaignPage } as unknown as DiceRollRepository,
    {} as never,
    {} as never,
    {} as never,
    {} as never,
    {} as never,
  );
  return { service, findByCampaignPage };
}

describe("DiceRollService.listVisibleCampaignRolls", () => {
  it("keeps only the rolls the port allows, in read order", async () => {
    const rolls = [shown(), hidden(), shown()];
    const { service } = makeService([{ rolls, hasMore: false }]);

    await expect(
      service.listVisibleCampaignRolls({ campaignId: "campaign-1", canView }),
    ).resolves.toEqual({
      rolls: [rolls[0], rolls[2]],
      hasMore: false,
      resume: null,
    });
  });

  it("reads fixed 100-row pages whatever the limit, resuming after the last roll examined", async () => {
    const first = many(hidden, 100);
    const second = [shown()];
    const { service, findByCampaignPage } = makeService([
      { rolls: first, hasMore: true },
      { rolls: second, hasMore: false },
    ]);

    const page = await service.listVisibleCampaignRolls({
      campaignId: "campaign-1",
      limit: 1,
      entityId: "entity-1",
      canView,
    });

    expect(page).toEqual({ rolls: second, hasMore: false, resume: null });
    expect(findByCampaignPage.mock.calls).toEqual([
      ["campaign-1", null, 100, "entity-1"],
      ["campaign-1", positionOf(first[99]), 100, "entity-1"],
    ]);
  });

  it("stops after 400 rows and hands back the last examined position, flagged for sealing", async () => {
    const pages = Array.from({ length: 6 }, () => ({
      rolls: many(hidden, 100),
      hasMore: true,
    }));
    const { service, findByCampaignPage } = makeService(pages);
    const onRowsExamined = vi.fn();

    const page = await service.listVisibleCampaignRolls({
      campaignId: "campaign-1",
      limit: 30,
      canView,
      onRowsExamined,
    });

    expect(findByCampaignPage).toHaveBeenCalledTimes(4);
    expect(onRowsExamined.mock.calls).toEqual([[100], [100], [100], [100]]);
    expect(page).toEqual({
      rolls: [],
      hasMore: true,
      resume: {
        cursor: encodeDiceRollCursor(positionOf(pages[3].rolls[99])),
        mustSeal: true,
      },
    });
  });

  it("resumes a full page from the last roll returned, never a hidden roll past it", async () => {
    const rolls = [shown(), shown(), hidden(), shown()];
    const { service } = makeService([{ rolls, hasMore: true }]);

    const page = await service.listVisibleCampaignRolls({
      campaignId: "campaign-1",
      limit: 2,
      canView,
    });

    expect(page).toEqual({
      rolls: [rolls[0], rolls[1]],
      hasMore: true,
      resume: {
        cursor: encodeDiceRollCursor(positionOf(rolls[1])),
        mustSeal: false,
      },
    });
  });

  // The anti-oracle property at this level: the answer is the same whether
  // or not rolls the viewer may not read exist beyond what they got.
  it("reports the same hasMore and cursor with or without hidden rolls after the last visible one", async () => {
    const visible = [shown(), shown()];

    const bare = await makeService([
      { rolls: visible, hasMore: false },
    ]).service.listVisibleCampaignRolls({ campaignId: "campaign-1", canView });
    const tailed = await makeService([
      { rolls: [...visible, ...many(hidden, 98)], hasMore: true },
      { rolls: many(hidden, 60), hasMore: false },
    ]).service.listVisibleCampaignRolls({ campaignId: "campaign-1", canView });

    expect(tailed).toEqual(bare);
    expect(tailed.hasMore).toBe(false);
  });

  it.each([
    [undefined, 30],
    [null, 30],
    [0, 1],
    [-5, 1],
    [500, 100],
  ])("clamps a limit of %s to %s", async (limit, expected) => {
    const { service } = makeService([
      { rolls: many(shown, 100), hasMore: true },
      { rolls: many(shown, 100), hasMore: false },
    ]);

    const page = await service.listVisibleCampaignRolls({
      campaignId: "campaign-1",
      limit,
      canView,
    });

    expect(page.rolls).toHaveLength(expected);
  });

  it("decodes the cursor, tuple or legacy bare timestamp, before the first read", async () => {
    const { service, findByCampaignPage } = makeService([]);
    const at = new Date("2024-01-01T00:00:00.000Z");

    await service.listVisibleCampaignRolls({
      campaignId: "campaign-1",
      before: encodeDiceRollCursor({ createdAt: at, id: "roll-1" }),
      canView,
    });
    await service.listVisibleCampaignRolls({
      campaignId: "campaign-1",
      before: at.toISOString(),
      canView,
    });

    expect(findByCampaignPage.mock.calls[0]).toEqual([
      "campaign-1",
      { createdAt: at, id: "roll-1" },
      100,
      null,
    ]);
    expect(findByCampaignPage.mock.calls[1]).toEqual([
      "campaign-1",
      { createdAt: at, id: null },
      100,
      null,
    ]);
  });

  it("rejects an unparseable cursor without reading", async () => {
    const { service, findByCampaignPage } = makeService([]);

    await expect(
      service.listVisibleCampaignRolls({
        campaignId: "campaign-1",
        before: "not-a-date",
        canView,
      }),
    ).rejects.toBeInstanceOf(ValidationError);
    expect(findByCampaignPage).not.toHaveBeenCalled();
  });
});
