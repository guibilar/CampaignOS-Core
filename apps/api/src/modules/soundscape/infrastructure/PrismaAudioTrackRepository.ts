import {
  AudioTrack,
  AudioTrackId,
  AudioTrackRepository,
  AudioTrackUsage,
  NotFoundError,
} from "@campaignos/domain";
import type { Prisma } from "@campaignos/database";

import { prisma } from "@campaignos/database";
import { AudioTrackMapper } from "./AudioTrackMapper";

type AudioTrackClient = Pick<Prisma.TransactionClient, "audioTrack">;

async function usageWith(
  client: AudioTrackClient,
  campaignId: string,
): Promise<AudioTrackUsage> {
  const result = await client.audioTrack.aggregate({
    where: { campaignId },
    _count: { _all: true },
    _sum: { sizeBytes: true },
  });

  return {
    trackCount: result._count._all,
    // _sum is null for an empty library, not 0.
    totalBytes: result._sum.sizeBytes ?? 0,
  };
}

export class PrismaAudioTrackRepository implements AudioTrackRepository {
  async findById(id: AudioTrackId): Promise<AudioTrack | null> {
    const record = await prisma.audioTrack.findUnique({
      where: { id: id.toString() },
    });

    return record ? AudioTrackMapper.toDomain(record) : null;
  }

  async findByCampaign(campaignId: string): Promise<AudioTrack[]> {
    const records = await prisma.audioTrack.findMany({
      where: { campaignId },
      // Name, not createdAt: this list is a library to pick from, so it is
      // read alphabetically far more often than chronologically.
      orderBy: { name: "asc" },
    });

    return records.map(AudioTrackMapper.toDomain);
  }

  /**
   * Both halves of the quota in one aggregate query rather than counting rows
   * in memory — the caller only needs the totals, and loading a 50-track
   * library to add up a column is work the database already does.
   */
  async usageForCampaign(campaignId: string): Promise<AudioTrackUsage> {
    return usageWith(prisma, campaignId);
  }

  async createWithinQuota(
    track: AudioTrack,
    assertWithinQuota: (usage: AudioTrackUsage) => void,
  ): Promise<void> {
    await prisma.$transaction(async (tx) => {
      // Transaction-scoped and keyed on the campaign, as the soundscape
      // channel and timeline locks are: released at commit/rollback, never
      // blocks another campaign, needs no migration.
      await tx.$executeRaw`
        SELECT pg_advisory_xact_lock(hashtext(${`audio-tracks:${track.CampaignId}`}))
      `;
      assertWithinQuota(await usageWith(tx, track.CampaignId));
      await tx.audioTrack.create({
        data: AudioTrackMapper.toPersistence(track),
      });
    });
  }
  async create(track: AudioTrack): Promise<void> {
    await prisma.audioTrack.create({
      data: AudioTrackMapper.toPersistence(track),
    });
  }

  async update(track: AudioTrack): Promise<void> {
    // updateMany + count: a track deleted between the caller's read and this
    // write is a NotFoundError, not Prisma's P2025 as an opaque 500.
    const { id, ...data } = AudioTrackMapper.toPersistence(track);
    const { count } = await prisma.audioTrack.updateMany({
      where: { id },
      data,
    });
    if (count === 0) {
      throw new NotFoundError("Audio track not found.");
    }
  }

  async delete(id: AudioTrackId): Promise<void> {
    const count = await prisma.$transaction(async (tx) => {
      const track = await tx.audioTrack.findUnique({
        where: { id: id.toString() },
        select: { campaignId: true },
      });

      if (!track) {
        return 0;
      }

      // The mix's own lock (PrismaSoundscapeChannelRepository.createSerialized).
      // Without it an add for this track could insert a channel between the
      // caller's channel purge and this delete, and the FK cascade would then
      // remove that channel inside the database where no client hears of it.
      // Under the lock the add either commits first (and the cascade's removal
      // is published by the caller) or runs after and finds no track.
      await tx.$executeRaw`
        SELECT pg_advisory_xact_lock(hashtext(${`soundscape-channels:${track.campaignId}`}))
      `;

      // deleteMany, not delete: two concurrent deletes both pass the
      // service's findById, and the loser's `delete` would throw P2025 — a
      // masked 500.
      const { count: deleted } = await tx.audioTrack.deleteMany({
        where: { id: id.toString() },
      });

      return deleted;
    });

    if (count === 0) {
      throw new NotFoundError("Audio track not found.");
    }
  }
}
