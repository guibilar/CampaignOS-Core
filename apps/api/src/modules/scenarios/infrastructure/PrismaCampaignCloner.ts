import { NotFoundError } from "@campaignos/domain";
import { claimOwnerAccount, prisma, Prisma } from "@campaignos/database";
import type {
  CampaignCloner,
  CloneCampaignInput,
} from "../application/CampaignCloner";
import type { CloneFileStore } from "./CloneFileStore";
import {
  buildCampaignClonePlan,
  type CloneSourceContent,
} from "./campaignClonePlan";

/**
 * Both clone transactions are interactive and issue one statement per
 * table, so their run time grows with the campaign. Prisma's default 5s
 * transaction timeout fails a large campaign (thousands of notes, long
 * bodies) or a slow database with "Transaction already closed", leaving it
 * impossible to clone at all. These bounds are deliberately generous — a
 * clone is a rare, user-initiated action, not a hot path.
 */
const CLONE_TRANSACTION_OPTIONS = {
  maxWait: 10_000,
  timeout: 60_000,
} as const;

/**
 * Copies one campaign's non-player content into a brand-new campaign row —
 * the materialization engine behind scenario presets, used in both
 * directions ("copy campaign as scenario" and "new campaign from scenario").
 *
 * Ordering is copy-files → write-rows → (on failure) delete-copied-files:
 * files and rows can't share a transaction, and this order means a crash at
 * any point leaves at worst orphaned files on disk, never a row whose URL
 * points at nothing.
 */
export class PrismaCampaignCloner implements CampaignCloner {
  constructor(private readonly fileStore: CloneFileStore) {}

  async cloneCampaign(input: CloneCampaignInput): Promise<string> {
    const sourceCampaignId = input.sourceCampaignId;

    // One REPEATABLE READ transaction so every findMany below sees the same
    // snapshot. At the default READ COMMITTED each statement took its own,
    // so a map and marker created mid-read could arrive as the marker
    // without its map, and the clone failed with an internal error.
    const source = await prisma.$transaction(
      async (tx) => {
        const campaign = await tx.campaign.findUnique({
          where: { id: sourceCampaignId },
        });
        if (!campaign) {
          return null;
        }

        const content: CloneSourceContent = {
          campaign,
          members: await tx.campaignMember.findMany({
            where: { campaignId: sourceCampaignId },
            select: { userId: true, role: true },
          }),
          entities: await tx.entity.findMany({
            where: { campaignId: sourceCampaignId },
          }),
          tags: await tx.tag.findMany({
            where: { campaignId: sourceCampaignId },
          }),
          entityTags: await tx.entityTag.findMany({
            where: { entity: { campaignId: sourceCampaignId } },
          }),
          relationships: await tx.relationship.findMany({
            where: { campaignId: sourceCampaignId },
          }),
          notes: await tx.note.findMany({
            where: { campaignId: sourceCampaignId },
          }),
          noteLinks: await tx.noteLink.findMany({
            where: { note: { campaignId: sourceCampaignId } },
          }),
          attachments: await tx.attachment.findMany({
            where: { note: { campaignId: sourceCampaignId } },
          }),
          events: await tx.event.findMany({
            where: { campaignId: sourceCampaignId },
          }),
          eventParticipants: await tx.eventParticipant.findMany({
            where: { event: { campaignId: sourceCampaignId } },
          }),
          maps: await tx.map.findMany({
            where: { campaignId: sourceCampaignId },
          }),
          markers: await tx.marker.findMany({
            where: { campaignId: sourceCampaignId },
          }),
          territories: await tx.territory.findMany({
            where: { campaignId: sourceCampaignId },
          }),
          counters: await tx.counter.findMany({
            where: { campaignId: sourceCampaignId },
          }),
          counterSteps: await tx.counterStep.findMany({
            where: { counter: { campaignId: sourceCampaignId } },
          }),
          timers: await tx.campaignTimer.findMany({
            where: { campaignId: sourceCampaignId },
          }),
          audioTracks: await tx.audioTrack.findMany({
            where: { campaignId: sourceCampaignId },
          }),
          theme: await tx.campaignTheme.findUnique({
            where: { campaignId: sourceCampaignId },
          }),
        };
        return content;
      },
      {
        isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead,
        ...CLONE_TRANSACTION_OPTIONS,
      },
    );

    if (!source) {
      throw new NotFoundError(
        `Campaign with ID "${sourceCampaignId}" not found.`,
      );
    }

    const plan = buildCampaignClonePlan(source, {
      cloningUserId: input.cloningUserId,
      targetName: input.targetName,
      targetDescription: input.targetDescription,
      targetKind: input.targetKind,
      idFactory: () => crypto.randomUUID(),
    });

    const copiedUrls = await this.fileStore.copyMany(plan.fileCopies);

    try {
      await prisma.$transaction(async (tx) => {
        const { inserts } = plan;
        // Unlike CampaignService.createCampaign, the OWNER member row is
        // created in the same transaction as the campaign — a clone must
        // never exist half-made, since nobody could see or repair it.
        // The new OWNER's row is locked and written first, so a concurrent
        // deletion of the cloning account cannot orphan the clone.
        await claimOwnerAccount(tx, inserts.member.userId);
        await tx.campaign.create({ data: inserts.campaign });
        await tx.campaignMember.create({ data: inserts.member });
        await tx.tag.createMany({ data: inserts.tags });
        await tx.entity.createMany({ data: inserts.entities });
        await tx.entityTag.createMany({ data: inserts.entityTags });
        await tx.relationship.createMany({ data: inserts.relationships });
        // Parent rows precede children in the plan, and Postgres validates
        // FKs at end-of-statement, so one createMany suffices for the tree.
        await tx.note.createMany({ data: inserts.notes });
        await tx.noteLink.createMany({ data: inserts.noteLinks });
        await tx.attachment.createMany({ data: inserts.attachments });
        await tx.event.createMany({ data: inserts.events });
        await tx.eventParticipant.createMany({
          data: inserts.eventParticipants,
        });
        await tx.map.createMany({ data: inserts.maps });
        await tx.marker.createMany({ data: inserts.markers });
        await tx.territory.createMany({ data: inserts.territories });
        await tx.counter.createMany({ data: inserts.counters });
        await tx.counterStep.createMany({ data: inserts.counterSteps });
        await tx.campaignTimer.createMany({ data: inserts.timers });
        await tx.audioTrack.createMany({ data: inserts.audioTracks });
        if (inserts.theme) {
          await tx.campaignTheme.create({ data: inserts.theme });
        }
      }, CLONE_TRANSACTION_OPTIONS);
    } catch (error) {
      // The rows never landed; remove the files copied for them so the only
      // possible residue of a failed clone is nothing at all.
      await this.fileStore.deleteMany(copiedUrls);
      throw error;
    }

    return plan.campaignId;
  }
}
