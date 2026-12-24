import { afterEach, describe, expect, it } from "vitest";
import { randomUUID } from "node:crypto";
import { Counter, CounterId } from "@campaignos/domain";
import { prisma } from "@campaignos/database";
import { PrismaCounterRepository } from "./PrismaCounterRepository";
import { CounterService } from "../application/CounterService";

const repository = new PrismaCounterRepository();
const createdCampaignIds: string[] = [];

async function createCampaign(): Promise<string> {
  const campaign = await prisma.campaign.create({
    data: { id: randomUUID(), name: `test-campaign-${randomUUID()}` },
  });
  createdCampaignIds.push(campaign.id);
  return campaign.id;
}

function makeCounter(campaignId: string): Counter {
  return Counter.create({
    campaignId,
    name: `doom-${randomUUID()}`,
    description: "When it fills, the gate opens.",
    stepCount: 6,
    steps: [
      { index: 2, description: "Strange dreams begin" },
      { index: 5, description: "The gate cracks open" },
    ],
  });
}

afterEach(async () => {
  if (createdCampaignIds.length > 0) {
    // Counters and their steps cascade off the campaign.
    await prisma.campaign.deleteMany({
      where: { id: { in: createdCampaignIds } },
    });
    createdCampaignIds.length = 0;
  }
});

describe("PrismaCounterRepository", () => {
  it("creates a counter with its steps and finds it by id", async () => {
    const campaignId = await createCampaign();
    const counter = makeCounter(campaignId);

    await repository.create(counter);
    const found = await repository.findById(counter.Id);

    expect(found).not.toBeNull();
    expect(found?.Name).toBe(counter.Name);
    expect(found?.Description).toBe("When it fills, the gate opens.");
    expect(found?.Filled).toBe(0);
    expect(found?.StepCount).toBe(6);
    expect(found?.Steps[1].Description).toBe("Strange dreams begin");
    expect(found?.Steps[4].Description).toBe("The gate cracks open");
    expect(found?.Steps[0].Description).toBeNull();
  });

  // Narrowed in the query, before the list cap, so a campaign's hidden prep
  // cannot crowd the revealed clocks out of a Player's list.
  it("lists only revealed counters when asked to", async () => {
    const campaignId = await createCampaign();
    const hidden = makeCounter(campaignId);
    await repository.create(hidden);
    const revealed = Counter.create({
      campaignId,
      name: `shown-${randomUUID()}`,
      stepCount: 4,
      visibleToPlayers: true,
    });
    await repository.create(revealed);

    const forPlayers = await repository.findByCampaign(campaignId, {
      visibleToPlayersOnly: true,
    });
    const forWriters = await repository.findByCampaign(campaignId);

    expect(forPlayers.map((counter) => counter.Id.toString())).toEqual([
      revealed.Id.toString(),
    ]);
    expect(forWriters).toHaveLength(2);
  });

  it("returns null for an unknown id", async () => {
    await expect(
      repository.findById(CounterId.fromString(randomUUID())),
    ).resolves.toBeNull();
  });

  it("lists a campaign's counters oldest first", async () => {
    const campaignId = await createCampaign();
    const first = makeCounter(campaignId);
    await repository.create(first);
    const second = makeCounter(campaignId);
    await repository.create(second);

    const found = await repository.findByCampaign(campaignId);

    expect(found.map((counter) => counter.Id.toString())).toEqual([
      first.Id.toString(),
      second.Id.toString(),
    ]);
  });

  it("scopes the list to one campaign", async () => {
    const campaignId = await createCampaign();
    const otherCampaignId = await createCampaign();
    await repository.create(makeCounter(campaignId));
    await repository.create(makeCounter(otherCampaignId));

    await expect(repository.findByCampaign(campaignId)).resolves.toHaveLength(
      1,
    );
  });

  it("persists progress", async () => {
    const campaignId = await createCampaign();
    const counter = makeCounter(campaignId);
    await repository.create(counter);

    counter.advance();
    counter.advance();
    await repository.update(counter);

    const found = await repository.findById(counter.Id);
    expect(found?.Filled).toBe(2);
    expect(found?.CurrentStepDescription).toBe("Strange dreams begin");
  });

  it("replaces the whole step set on resize, keeping surviving text", async () => {
    const campaignId = await createCampaign();
    const counter = makeCounter(campaignId);
    counter.setProgress(6);
    await repository.create(counter);

    counter.resizeSteps(3);
    await repository.update(counter);

    const found = await repository.findById(counter.Id);
    expect(found?.StepCount).toBe(3);
    // Clamped down with the resize — a 6/6 clock cut to 3 steps is 3/3.
    expect(found?.Filled).toBe(3);
    expect(found?.Steps[1].Description).toBe("Strange dreams begin");
    await expect(
      prisma.counterStep.count({ where: { counterId: counter.Id.toString() } }),
    ).resolves.toBe(3);
  });

  it("grows a counter, leaving the new steps blank", async () => {
    const campaignId = await createCampaign();
    const counter = makeCounter(campaignId);
    await repository.create(counter);

    counter.resizeSteps(8, [{ index: 8, description: "Harrow falls" }]);
    await repository.update(counter);

    const found = await repository.findById(counter.Id);
    expect(found?.StepCount).toBe(8);
    expect(found?.Steps[6].Description).toBeNull();
    expect(found?.Steps[7].Description).toBe("Harrow falls");
  });

  it("deletes a counter and cascades its steps", async () => {
    const campaignId = await createCampaign();
    const counter = makeCounter(campaignId);
    await repository.create(counter);

    await repository.delete(counter.Id);

    await expect(repository.findById(counter.Id)).resolves.toBeNull();
    await expect(
      prisma.counterStep.count({ where: { counterId: counter.Id.toString() } }),
    ).resolves.toBe(0);
  });

  it("cascades away with its campaign", async () => {
    const campaignId = await createCampaign();
    const counter = makeCounter(campaignId);
    await repository.create(counter);

    await prisma.campaign.delete({ where: { id: campaignId } });
    createdCampaignIds.length = 0;

    await expect(repository.findById(counter.Id)).resolves.toBeNull();
  });

  it("does not lose concurrent advances (read-modify-write race)", async () => {
    const campaignId = await createCampaign();
    const counter = makeCounter(campaignId);
    await repository.create(counter);
    const service = new CounterService(repository);

    await Promise.all(
      Array.from({ length: 5 }, () =>
        service.advanceCounter(counter.Id.toString()),
      ),
    );

    const found = await repository.findById(counter.Id);
    expect(found?.Filled).toBe(5);
  });
});

describe("PrismaCounterRepository.delete", () => {
  it("reports a second delete as not found rather than an opaque error", async () => {
    const campaignId = await createCampaign();
    const counter = makeCounter(campaignId);
    await repository.create(counter);

    await repository.delete(counter.Id);
    await expect(repository.delete(counter.Id)).rejects.toThrow(
      "Counter not found.",
    );
  });
});
