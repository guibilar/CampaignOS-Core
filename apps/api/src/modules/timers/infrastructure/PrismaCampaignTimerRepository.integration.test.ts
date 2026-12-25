import { afterEach, describe, expect, it } from "vitest";
import { randomUUID } from "node:crypto";
import {
  CampaignTimer,
  CampaignTimerId,
  NotFoundError,
} from "@campaignos/domain";
import { prisma } from "@campaignos/database";
import { PrismaCampaignTimerRepository } from "./PrismaCampaignTimerRepository";
import { CampaignTimerService } from "../application/CampaignTimerService";

const repository = new PrismaCampaignTimerRepository();
const createdCampaignIds: string[] = [];

async function createCampaign(): Promise<string> {
  const campaign = await prisma.campaign.create({
    data: { id: randomUUID(), name: `test-campaign-${randomUUID()}` },
  });
  createdCampaignIds.push(campaign.id);
  return campaign.id;
}

function countdown(campaignId: string): CampaignTimer {
  return CampaignTimer.create({
    campaignId,
    label: `ritual-${randomUUID()}`,
    mode: "COUNTDOWN",
    durationSeconds: 600,
    visibleToPlayers: false,
  });
}

afterEach(async () => {
  if (createdCampaignIds.length > 0) {
    // Timers cascade off the campaign.
    await prisma.campaign.deleteMany({
      where: { id: { in: createdCampaignIds } },
    });
    createdCampaignIds.length = 0;
  }
});

describe("PrismaCampaignTimerRepository", () => {
  it("creates a timer and finds it by id", async () => {
    const campaignId = await createCampaign();
    const timer = countdown(campaignId);

    await repository.create(timer);
    const found = await repository.findById(timer.Id);

    expect(found).not.toBeNull();
    expect(found?.Label).toBe(timer.Label);
    expect(found?.Mode).toBe("COUNTDOWN");
    expect(found?.State).toBe("IDLE");
    expect(found?.DurationSeconds).toBe(600);
    expect(found?.VisibleToPlayers).toBe(false);
    expect(found?.RoundNumber).toBe(1);
  });

  it("returns null for an unknown id", async () => {
    expect(await repository.findById(CampaignTimerId.create())).toBeNull();
  });

  it("round-trips a running timer's start instant", async () => {
    const campaignId = await createCampaign();
    const timer = countdown(campaignId);
    const startedAt = new Date("2026-03-04T18:30:00.000Z");

    await repository.create(timer);
    timer.start(startedAt);
    await repository.update(timer);

    const found = await repository.findById(timer.Id);

    // The whole time model rests on this instant surviving persistence
    // exactly — a rounded or shifted startedAt is a wrong clock on every
    // client at the table.
    expect(found?.State).toBe("RUNNING");
    expect(found?.StartedAt?.toISOString()).toBe(startedAt.toISOString());
    expect(
      found?.elapsedSecondsAt(new Date(startedAt.getTime() + 45_000)),
    ).toBe(45);
  });

  it("banks elapsed time and clears startedAt on pause", async () => {
    const campaignId = await createCampaign();
    const timer = countdown(campaignId);
    const startedAt = new Date("2026-03-04T18:30:00.000Z");

    await repository.create(timer);
    timer.start(startedAt);
    await repository.update(timer);
    timer.pause(new Date(startedAt.getTime() + 20_000));
    await repository.update(timer);

    const found = await repository.findById(timer.Id);

    expect(found?.State).toBe("PAUSED");
    expect(found?.StartedAt).toBeNull();
    expect(found?.ElapsedSeconds).toBe(20);
  });

  // The column used to be Int, so a sub-second pause was rounded away on
  // every cycle; it now keeps the fraction the domain banks.
  it("keeps a fractional banked elapsed time", async () => {
    const campaignId = await createCampaign();
    const timer = countdown(campaignId);
    const startedAt = new Date("2026-03-04T18:30:00.000Z");

    await repository.create(timer);
    timer.start(startedAt);
    timer.pause(new Date(startedAt.getTime() + 20_350));
    await repository.update(timer);

    const found = await repository.findById(timer.Id);

    expect(found?.ElapsedSeconds).toBe(20.35);
  });

  it("lists a campaign's timers oldest first, scoped to that campaign", async () => {
    const campaignId = await createCampaign();
    const otherCampaignId = await createCampaign();

    const first = countdown(campaignId);
    const second = countdown(campaignId);
    await repository.create(first);
    await repository.create(second);
    await repository.create(countdown(otherCampaignId));

    const found = await repository.findByCampaign(campaignId);

    expect(found.map((timer) => timer.Id.toString())).toEqual([
      first.Id.toString(),
      second.Id.toString(),
    ]);
  });

  it("finds the campaign's round clock and ignores other modes", async () => {
    const campaignId = await createCampaign();
    const round = CampaignTimer.create({
      campaignId,
      label: "Turn clock",
      mode: "ROUND",
      durationSeconds: 30,
    });

    await repository.create(countdown(campaignId));
    await repository.create(round);

    const found = await repository.findRoundTimerByCampaign(campaignId);

    expect(found?.Id.toString()).toBe(round.Id.toString());
  });

  it("returns null when the campaign has no round clock", async () => {
    const campaignId = await createCampaign();
    await repository.create(countdown(campaignId));

    expect(await repository.findRoundTimerByCampaign(campaignId)).toBeNull();
  });

  it("rejects a second round clock in the same campaign", async () => {
    const campaignId = await createCampaign();
    const makeRound = () =>
      CampaignTimer.create({
        campaignId,
        label: "Turn clock",
        mode: "ROUND",
        durationSeconds: 30,
      });

    await repository.create(makeRound());

    // The partial unique index from the add_campaign_timers migration. This
    // is what makes "the campaign's round clock" a well-defined thing for the
    // Combat window to drive, even against a concurrent second create.
    //
    // Asserting the message, not just that it throws: a raw Prisma P2002
    // escaping here is masked as "Unexpected error." by the GraphQL layer,
    // which tells the owner nothing about what they did wrong.
    await expect(repository.create(makeRound())).rejects.toThrow(
      "This campaign already has a round clock. Edit that one instead.",
    );
  });

  it("rejects switching an existing timer into a taken round slot", async () => {
    const campaignId = await createCampaign();
    const existing = countdown(campaignId);

    await repository.create(
      CampaignTimer.create({
        campaignId,
        label: "Turn clock",
        mode: "ROUND",
        durationSeconds: 30,
      }),
    );
    await repository.create(existing);

    existing.changeMode("ROUND", 20);

    await expect(repository.update(existing)).rejects.toThrow(
      "This campaign already has a round clock. Edit that one instead.",
    );
  });

  it("allows a round clock per campaign, not per database", async () => {
    const campaignId = await createCampaign();
    const otherCampaignId = await createCampaign();
    const makeRound = (id: string) =>
      CampaignTimer.create({
        campaignId: id,
        label: "Turn clock",
        mode: "ROUND",
        durationSeconds: 30,
      });

    await repository.create(makeRound(campaignId));

    await expect(
      repository.create(makeRound(otherCampaignId)),
    ).resolves.toBeUndefined();
  });

  it("deletes a timer", async () => {
    const campaignId = await createCampaign();
    const timer = countdown(campaignId);

    await repository.create(timer);
    // Revealed after the caller read it: the deletion is announced to whoever
    // could see the row as it was when it went.
    timer.setVisibleToPlayers(true);
    await repository.update(timer);
    const deleted = await repository.delete(timer.Id);

    expect(deleted.VisibleToPlayers).toBe(true);
    expect(await repository.findById(timer.Id)).toBeNull();
  });

  it("reports a timer another request already deleted as not found", async () => {
    const campaignId = await createCampaign();
    const timer = countdown(campaignId);

    await repository.create(timer);
    await repository.delete(timer.Id);

    await expect(repository.delete(timer.Id)).rejects.toThrow(NotFoundError);
  });

  it("cascades away with its campaign", async () => {
    const campaignId = await createCampaign();
    const timer = countdown(campaignId);
    await repository.create(timer);

    await prisma.campaign.delete({ where: { id: campaignId } });
    createdCampaignIds.length = 0;

    expect(await repository.findById(timer.Id)).toBeNull();
  });

  it("does not lose concurrent round advances (read-modify-write race)", async () => {
    const campaignId = await createCampaign();
    const timer = CampaignTimer.create({
      campaignId,
      label: "Rounds",
      mode: "ROUND",
      durationSeconds: 30,
    });
    await repository.create(timer);
    const service = new CampaignTimerService(repository);

    await Promise.all(
      Array.from({ length: 5 }, () =>
        service.advanceRound(timer.Id.toString(), new Date()),
      ),
    );

    const found = await repository.findById(timer.Id);
    expect(found?.RoundNumber).toBe(6);
  });
});
