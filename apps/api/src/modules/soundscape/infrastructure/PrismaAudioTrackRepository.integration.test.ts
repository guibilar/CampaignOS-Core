import { afterEach, describe, expect, it } from "vitest";
import { randomUUID } from "node:crypto";
import {
  AudioTrack,
  AudioTrackId,
  NotFoundError,
  ValidationError,
} from "@campaignos/domain";
import { prisma } from "@campaignos/database";
import { PrismaAudioTrackRepository } from "./PrismaAudioTrackRepository";

const repository = new PrismaAudioTrackRepository();
const createdCampaignIds: string[] = [];

async function createCampaign(): Promise<string> {
  const campaign = await prisma.campaign.create({
    data: { id: randomUUID(), name: `test-campaign-${randomUUID()}` },
  });
  createdCampaignIds.push(campaign.id);
  return campaign.id;
}

function makeTrack(
  campaignId: string,
  overrides: Partial<{ name: string; sizeBytes: number }> = {},
): AudioTrack {
  return AudioTrack.create({
    campaignId,
    name: overrides.name ?? `ambience-${randomUUID()}`,
    url: `/uploads/${campaignId}/${randomUUID()}.mp3`,
    fileName: "ambience.mp3",
    mimeType: "audio/mpeg",
    sizeBytes: overrides.sizeBytes ?? 1_000_000,
    durationSeconds: 128,
  });
}

afterEach(async () => {
  if (createdCampaignIds.length > 0) {
    // Tracks cascade off the campaign.
    await prisma.campaign.deleteMany({
      where: { id: { in: createdCampaignIds } },
    });
    createdCampaignIds.length = 0;
  }
});

describe("PrismaAudioTrackRepository", () => {
  it("creates a track and finds it by id", async () => {
    const campaignId = await createCampaign();
    const track = makeTrack(campaignId);

    await repository.create(track);
    const found = await repository.findById(track.Id);

    expect(found).not.toBeNull();
    expect(found?.Name).toBe(track.Name);
    expect(found?.Url).toBe(track.Url);
    expect(found?.MimeType).toBe("audio/mpeg");
    expect(found?.SizeBytes).toBe(1_000_000);
    expect(found?.DurationSeconds).toBe(128);
  });

  it("returns null for an unknown id", async () => {
    expect(await repository.findById(AudioTrackId.create())).toBeNull();
  });

  it("lists a campaign's tracks alphabetically", async () => {
    const campaignId = await createCampaign();
    await repository.create(makeTrack(campaignId, { name: "Tavern" }));
    await repository.create(makeTrack(campaignId, { name: "Argument" }));
    await repository.create(makeTrack(campaignId, { name: "Market" }));

    const found = await repository.findByCampaign(campaignId);

    expect(found.map((track) => track.Name)).toEqual([
      "Argument",
      "Market",
      "Tavern",
    ]);
  });

  it("scopes the list to its own campaign", async () => {
    const mine = await createCampaign();
    const theirs = await createCampaign();
    await repository.create(makeTrack(mine, { name: "Mine" }));
    await repository.create(makeTrack(theirs, { name: "Theirs" }));

    const found = await repository.findByCampaign(mine);

    expect(found.map((track) => track.Name)).toEqual(["Mine"]);
  });

  it("persists a rename", async () => {
    const campaignId = await createCampaign();
    const track = makeTrack(campaignId);
    await repository.create(track);

    track.rename("Tavern — quiet");
    await repository.update(track);

    expect((await repository.findById(track.Id))?.Name).toBe("Tavern — quiet");
  });

  it("deletes a track", async () => {
    const campaignId = await createCampaign();
    const track = makeTrack(campaignId);
    await repository.create(track);

    await repository.delete(track.Id);

    expect(await repository.findById(track.Id)).toBeNull();
  });

  it("reports a delete of a track that is already gone as NotFound", async () => {
    const campaignId = await createCampaign();
    const track = makeTrack(campaignId);
    await repository.create(track);

    await repository.delete(track.Id);

    await expect(repository.delete(track.Id)).rejects.toThrow(NotFoundError);
  });

  // The quota check and the insert run under one per-campaign lock, so
  // parallel uploads into a library with one slot left admit exactly one.
  it("admits only as many concurrent uploads as the quota allows", async () => {
    const campaignId = await createCampaign();
    const limit = 2;
    await repository.create(makeTrack(campaignId));

    const results = await Promise.allSettled(
      Array.from({ length: 5 }, () =>
        repository.createWithinQuota(makeTrack(campaignId), (usage) => {
          if (usage.trackCount >= limit) {
            throw new ValidationError("full");
          }
        }),
      ),
    );

    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    expect(
      results.filter(
        (r) => r.status === "rejected" && r.reason instanceof ValidationError,
      ),
    ).toHaveLength(4);
    expect((await repository.usageForCampaign(campaignId)).trackCount).toBe(
      limit,
    );
  });

  it("cascades tracks when their campaign is deleted", async () => {
    const campaignId = await createCampaign();
    const track = makeTrack(campaignId);
    await repository.create(track);

    await prisma.campaign.delete({ where: { id: campaignId } });
    createdCampaignIds.length = 0;

    expect(await repository.findById(track.Id)).toBeNull();
  });

  describe("usageForCampaign", () => {
    it("sums count and bytes across the campaign's library", async () => {
      const campaignId = await createCampaign();
      await repository.create(makeTrack(campaignId, { sizeBytes: 1_000 }));
      await repository.create(makeTrack(campaignId, { sizeBytes: 2_500 }));

      expect(await repository.usageForCampaign(campaignId)).toEqual({
        trackCount: 2,
        totalBytes: 3_500,
      });
    });

    // _sum is null rather than 0 for an empty set, which would sail through
    // the quota comparison as NaN if it were not defaulted.
    it("reports zero bytes for an empty library", async () => {
      const campaignId = await createCampaign();

      expect(await repository.usageForCampaign(campaignId)).toEqual({
        trackCount: 0,
        totalBytes: 0,
      });
    });

    it("does not count another campaign's tracks", async () => {
      const mine = await createCampaign();
      const theirs = await createCampaign();
      await repository.create(makeTrack(mine, { sizeBytes: 1_000 }));
      await repository.create(makeTrack(theirs, { sizeBytes: 9_000 }));

      expect(await repository.usageForCampaign(mine)).toEqual({
        trackCount: 1,
        totalBytes: 1_000,
      });
    });
  });
});
