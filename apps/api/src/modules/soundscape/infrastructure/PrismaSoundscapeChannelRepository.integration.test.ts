import { afterEach, describe, expect, it } from "vitest";
import { randomUUID } from "node:crypto";
import { AudioTrack, SoundscapeChannel } from "@campaignos/domain";
import { prisma } from "@campaignos/database";
import { PrismaAudioTrackRepository } from "./PrismaAudioTrackRepository";
import { PrismaSoundscapeChannelRepository } from "./PrismaSoundscapeChannelRepository";

const repository = new PrismaSoundscapeChannelRepository();
const tracks = new PrismaAudioTrackRepository();
const createdCampaignIds: string[] = [];

async function createCampaign(): Promise<string> {
  const campaign = await prisma.campaign.create({
    data: { id: randomUUID(), name: `test-campaign-${randomUUID()}` },
  });
  createdCampaignIds.push(campaign.id);
  return campaign.id;
}

async function createTrack(campaignId: string): Promise<AudioTrack> {
  const track = AudioTrack.create({
    campaignId,
    name: `ambience-${randomUUID()}`,
    url: `/uploads/${campaignId}/${randomUUID()}.mp3`,
    fileName: "ambience.mp3",
    mimeType: "audio/mpeg",
    sizeBytes: 1_000,
    durationSeconds: 100,
  });
  await tracks.create(track);
  return track;
}

function makeChannel(campaignId: string, trackId: string, label = "Rain") {
  return SoundscapeChannel.create({
    campaignId,
    source: "UPLOAD",
    trackId,
    label,
    durationSeconds: 100,
  });
}

afterEach(async () => {
  if (createdCampaignIds.length > 0) {
    await prisma.campaign.deleteMany({
      where: { id: { in: createdCampaignIds } },
    });
    createdCampaignIds.length = 0;
  }
});

/**
 * Resolves once some transaction is waiting on an advisory lock — proof the
 * second party in a test has actually reached the lock rather than merely
 * been given a head start.
 */
async function waitForAdvisoryLockWaiter(): Promise<void> {
  for (let attempt = 0; attempt < 200; attempt += 1) {
    const rows = await prisma.$queryRaw<Array<{ waiting: bigint }>>`
      SELECT count(*) AS waiting FROM pg_stat_activity
      WHERE wait_event_type = 'Lock' AND wait_event = 'advisory'
    `;
    if (Number(rows[0]?.waiting ?? 0) > 0) {
      return;
    }
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  throw new Error("No transaction ever queued on the soundscape lock.");
}

describe("PrismaSoundscapeChannelRepository", () => {
  it("serializes concurrent adds so each one sees the other", async () => {
    const campaignId = await createCampaign();
    const track = await createTrack(campaignId);
    const seen: number[] = [];
    let releaseFirst!: () => void;
    const firstHolding = new Promise<void>((resolve) => {
      releaseFirst = resolve;
    });
    let firstEntered!: () => void;
    const entered = new Promise<void>((resolve) => {
      firstEntered = resolve;
    });

    // Two adds racing, each allowed only if the mix is empty — the shape of
    // the one-YouTube-channel rule. The first holds the lock until the second
    // is provably queued on it, so the outcome does not depend on timing.
    const add = (holdLock: boolean) =>
      repository.createSerialized(campaignId, async (existing) => {
        seen.push(existing.length);
        if (existing.length > 0) {
          throw new Error("already one");
        }
        if (holdLock) {
          firstEntered();
          await firstHolding;
        }
        return makeChannel(campaignId, track.Id.toString());
      });

    const first = add(true);
    await entered;
    const second = add(false);
    await waitForAdvisoryLockWaiter();
    releaseFirst();

    const results = await Promise.allSettled([first, second]);

    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    expect(seen).toEqual([0, 1]);
    expect(await repository.findByCampaign(campaignId)).toHaveLength(1);
  });

  it("modify serializes concurrent writes to one channel", async () => {
    const campaignId = await createCampaign();
    const track = await createTrack(campaignId);
    const channel = makeChannel(campaignId, track.Id.toString());
    channel.setMixVolume(1, new Date());
    await repository.create(channel);

    // Ten writers each lowering the volume from what they read. A plain
    // read-then-update lets them read the same value and lose each other's
    // step; under the row lock every step lands.
    await Promise.all(
      Array.from({ length: 10 }, () =>
        repository.modify(channel.Id, (locked) =>
          locked.setMixVolume(locked.MixVolume - 0.05, new Date()),
        ),
      ),
    );

    const stored = await repository.findById(channel.Id);
    expect(stored?.MixVolume).toBeCloseTo(0.5, 5);
  });

  it("modify and delete report a channel that is already gone", async () => {
    const campaignId = await createCampaign();
    const track = await createTrack(campaignId);
    const channel = makeChannel(campaignId, track.Id.toString());
    await repository.create(channel);

    expect(await repository.delete(channel.Id)).toBe(true);
    expect(await repository.delete(channel.Id)).toBe(false);
    expect(
      await repository.modify(channel.Id, (locked) =>
        locked.setMixVolume(0.1, new Date()),
      ),
    ).toBeNull();
  });

  it("creates a channel and finds it by id", async () => {
    const campaignId = await createCampaign();
    const track = await createTrack(campaignId);
    const channel = makeChannel(campaignId, track.Id.toString());

    await repository.create(channel);
    const found = await repository.findById(channel.Id);

    expect(found?.Label).toBe("Rain");
    expect(found?.Source).toBe("UPLOAD");
    expect(found?.TrackId).toBe(track.Id.toString());
    expect(found?.State).toBe("PAUSED");
  });

  it("lists a campaign's mix in creation order", async () => {
    const campaignId = await createCampaign();
    const track = await createTrack(campaignId);
    for (const label of ["First", "Second", "Third"]) {
      await repository.create(
        makeChannel(campaignId, track.Id.toString(), label),
      );
    }

    const found = await repository.findByCampaign(campaignId);

    // Layer order, not alphabetical: a rename must not move the faders.
    expect(found.map((channel) => channel.Label)).toEqual([
      "First",
      "Second",
      "Third",
    ]);
  });

  // The invariant the whole derived-time model rests on has to survive a
  // round trip through Postgres, not just through the constructor.
  it("round-trips a playing channel's anchor", async () => {
    const campaignId = await createCampaign();
    const track = await createTrack(campaignId);
    const channel = makeChannel(campaignId, track.Id.toString());
    const startedAt = new Date("2024-06-01T12:00:00.000Z");

    channel.play(startedAt);
    await repository.create(channel);

    const found = await repository.findById(channel.Id);
    expect(found?.State).toBe("PLAYING");
    expect(found?.StartedAt?.toISOString()).toBe(startedAt.toISOString());
    // 30 seconds after the stored anchor.
    expect(found?.positionSecondsAt(new Date("2024-06-01T12:00:30.000Z"))).toBe(
      30,
    );
  });

  it("persists a fractional seek position", async () => {
    const campaignId = await createCampaign();
    const track = await createTrack(campaignId);
    const channel = makeChannel(campaignId, track.Id.toString());

    channel.seekTo(12.25, new Date());
    await repository.create(channel);

    expect((await repository.findById(channel.Id))?.OffsetSeconds).toBe(12.25);
  });

  it("updates volume and loop", async () => {
    const campaignId = await createCampaign();
    const track = await createTrack(campaignId);
    const channel = makeChannel(campaignId, track.Id.toString());
    await repository.create(channel);

    channel.setMixVolume(0.35, new Date());
    channel.setLoop(true, new Date());
    await repository.update(channel);

    const found = await repository.findById(channel.Id);
    expect(found?.MixVolume).toBe(0.35);
    expect(found?.Loop).toBe(true);
  });

  it("clears a campaign's whole mix", async () => {
    const campaignId = await createCampaign();
    const track = await createTrack(campaignId);
    await repository.create(makeChannel(campaignId, track.Id.toString(), "A"));
    await repository.create(makeChannel(campaignId, track.Id.toString(), "B"));

    expect(await repository.deleteByCampaign(campaignId)).toBe(2);
    expect(await repository.findByCampaign(campaignId)).toEqual([]);
  });

  it("does not clear another campaign's mix", async () => {
    const mine = await createCampaign();
    const theirs = await createCampaign();
    const myTrack = await createTrack(mine);
    const theirTrack = await createTrack(theirs);
    await repository.create(makeChannel(mine, myTrack.Id.toString()));
    await repository.create(makeChannel(theirs, theirTrack.Id.toString()));

    await repository.deleteByCampaign(mine);

    expect(await repository.findByCampaign(theirs)).toHaveLength(1);
  });

  describe("track deletion", () => {
    it("removes the channels pointing at a track", async () => {
      const campaignId = await createCampaign();
      const track = await createTrack(campaignId);
      const other = await createTrack(campaignId);
      await repository.create(
        makeChannel(campaignId, track.Id.toString(), "A"),
      );
      await repository.create(
        makeChannel(campaignId, other.Id.toString(), "B"),
      );

      expect(await repository.deleteByTrack(track.Id.toString())).toBe(1);

      const remaining = await repository.findByCampaign(campaignId);
      expect(remaining.map((channel) => channel.Label)).toEqual(["B"]);
    });

    // deleteByTrack exists so the service can publish before the row goes.
    // This is the safety net underneath it, for any path that skips that.
    it("cascades when the track row is deleted directly", async () => {
      const campaignId = await createCampaign();
      const track = await createTrack(campaignId);
      const channel = makeChannel(campaignId, track.Id.toString());
      await repository.create(channel);

      await tracks.delete(track.Id);

      expect(await repository.findById(channel.Id)).toBeNull();
    });

    // The track delete takes the mix's lock, so an add already inside it
    // finishes first and its channel is the cascade's to remove — never one
    // inserted after the caller's purge and before the delete, unannounced.
    it("waits for an in-flight add before deleting the track", async () => {
      const campaignId = await createCampaign();
      const track = await createTrack(campaignId);
      let releaseAdd!: () => void;
      const addHolding = new Promise<void>((resolve) => {
        releaseAdd = resolve;
      });
      let addEntered!: () => void;
      const entered = new Promise<void>((resolve) => {
        addEntered = resolve;
      });

      const add = repository.createSerialized(campaignId, async () => {
        addEntered();
        await addHolding;
        return makeChannel(campaignId, track.Id.toString());
      });
      await entered;

      let deleted = false;
      const remove = tracks.delete(track.Id).then(() => {
        deleted = true;
      });
      // Proven queued on the mix's lock rather than given a fixed head start.
      await waitForAdvisoryLockWaiter();
      expect(deleted).toBe(false);

      releaseAdd();
      await add;
      await remove;

      expect(await repository.findByCampaign(campaignId)).toEqual([]);
    });

    it("reports an add for a track that no longer exists as not found", async () => {
      const campaignId = await createCampaign();

      await expect(
        repository.createSerialized(campaignId, async () =>
          makeChannel(campaignId, randomUUID()),
        ),
      ).rejects.toMatchObject({ name: "NotFoundError" });
    });
  });

  it("cascades when the campaign is deleted", async () => {
    const campaignId = await createCampaign();
    const track = await createTrack(campaignId);
    const channel = makeChannel(campaignId, track.Id.toString());
    await repository.create(channel);

    await prisma.campaign.delete({ where: { id: campaignId } });
    createdCampaignIds.length = 0;

    expect(await repository.findById(channel.Id)).toBeNull();
  });
});
