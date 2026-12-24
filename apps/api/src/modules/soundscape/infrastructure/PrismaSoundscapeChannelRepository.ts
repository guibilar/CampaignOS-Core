import {
  NotFoundError,
  SoundscapeChannel,
  SoundscapeChannelId,
  SoundscapeChannelRepository,
} from "@campaignos/domain";

import { prisma } from "@campaignos/database";
import { SoundscapeChannelMapper } from "./SoundscapeChannelMapper";

export class PrismaSoundscapeChannelRepository implements SoundscapeChannelRepository {
  async findById(id: SoundscapeChannelId): Promise<SoundscapeChannel | null> {
    const record = await prisma.soundscapeChannel.findUnique({
      where: { id: id.toString() },
    });

    return record ? SoundscapeChannelMapper.toDomain(record) : null;
  }

  async findByCampaign(campaignId: string): Promise<SoundscapeChannel[]> {
    const records = await prisma.soundscapeChannel.findMany({
      where: { campaignId },
      // Creation order, not name: the mix is a stack of layers the
      // Storyteller built up, and shuffling it alphabetically on every
      // rename would move the faders under their hands.
      orderBy: { createdAt: "asc" },
    });

    return records.map(SoundscapeChannelMapper.toDomain);
  }

  async create(channel: SoundscapeChannel): Promise<void> {
    await prisma.soundscapeChannel.create({
      data: SoundscapeChannelMapper.toPersistence(channel),
    });
  }

  async createSerialized(
    campaignId: string,
    build: (existing: SoundscapeChannel[]) => Promise<SoundscapeChannel>,
  ): Promise<SoundscapeChannel> {
    return prisma.$transaction(async (tx) => {
      // Transaction-scoped and keyed on the campaign, as PrismaEventRepository's
      // timeline lock: released at commit/rollback, never blocks another
      // campaign, needs no migration.
      await tx.$executeRaw`
        SELECT pg_advisory_xact_lock(hashtext(${`soundscape-channels:${campaignId}`}))
      `;
      const records = await tx.soundscapeChannel.findMany({
        where: { campaignId },
        orderBy: { createdAt: "asc" },
      });
      const channel = await build(
        records.map(SoundscapeChannelMapper.toDomain),
      );
      try {
        await tx.soundscapeChannel.create({
          data: SoundscapeChannelMapper.toPersistence(channel),
        });
      } catch (error) {
        // The track went away between `build` reading it and this insert —
        // a foreign-key miss, which is "not found" to the caller rather than
        // a masked 500.
        if (isForeignKeyViolation(error)) {
          throw new NotFoundError("Audio track not found.");
        }
        throw error;
      }
      return channel;
    });
  }

  async update(channel: SoundscapeChannel): Promise<void> {
    // updateMany + count: a channel removed between the caller's read and
    // this write is a NotFoundError, not Prisma's P2025 as an opaque 500.
    const { id, ...data } = SoundscapeChannelMapper.toPersistence(channel);
    const { count } = await prisma.soundscapeChannel.updateMany({
      where: { id },
      data,
    });
    if (count === 0) {
      throw new NotFoundError("Soundscape channel not found.");
    }
  }

  async modify(
    id: SoundscapeChannelId,
    mutate: (channel: SoundscapeChannel) => void,
  ): Promise<SoundscapeChannel | null> {
    return prisma.$transaction(async (tx) => {
      // Row lock, as PrismaCampaignTimerRepository.modify: a second write to
      // the same channel blocks here until the first commits, then reads it.
      const locked = await tx.$queryRaw<{ id: string }[]>`
        SELECT "id" FROM "SoundscapeChannel" WHERE "id" = ${id.toString()} FOR UPDATE
      `;

      if (locked.length === 0) {
        return null;
      }

      const record = await tx.soundscapeChannel.findUnique({
        where: { id: id.toString() },
      });

      if (!record) {
        return null;
      }

      const channel = SoundscapeChannelMapper.toDomain(record);
      mutate(channel);

      await tx.soundscapeChannel.update({
        where: { id: channel.Id.toString() },
        data: SoundscapeChannelMapper.toPersistence(channel),
      });

      return channel;
    });
  }

  async delete(id: SoundscapeChannelId): Promise<boolean> {
    // deleteMany rather than delete: a remove racing another remove (or a
    // track deletion's cascade) finds nothing, which is a NotFound for the
    // caller rather than Prisma's P2025 surfacing as "Unexpected error."
    const { count } = await prisma.soundscapeChannel.deleteMany({
      where: { id: id.toString() },
    });

    return count > 0;
  }

  async deleteByCampaign(campaignId: string): Promise<number> {
    const { count } = await prisma.soundscapeChannel.deleteMany({
      where: { campaignId },
    });

    return count;
  }

  /**
   * The FK already cascades, so this is not what guarantees integrity — it is
   * what lets the service know a mix changed *before* the track row goes, so
   * it can publish the new mix to every listening client. A cascade fires
   * inside the database and tells nobody.
   */
  async deleteByTrack(trackId: string): Promise<number> {
    const { count } = await prisma.soundscapeChannel.deleteMany({
      where: { trackId },
    });

    return count;
  }
}

function isForeignKeyViolation(error: unknown): boolean {
  return (
    typeof error === "object" &&
    error !== null &&
    "code" in error &&
    (error as { code?: unknown }).code === "P2003"
  );
}
