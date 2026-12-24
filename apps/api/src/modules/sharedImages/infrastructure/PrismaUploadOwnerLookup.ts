import { prisma } from "@campaignos/database";
import {
  normalizeMapVisibility,
  type EntityVisibility,
  type EventVisibility,
  type NoteVisibility,
} from "@campaignos/domain";

import type { UploadOwnerLookup } from "../application/SharedImageService";
import type { UploadGate } from "../application/uploadGate";

export type { UploadGate } from "../application/uploadGate";

/**
 * Who a file's containing directory belongs to, and therefore what it takes
 * to be allowed to read it.
 *
 * Most uploads are campaign content and need membership. Avatars are not:
 * they belong to a User, and are shown in member lists, session attendee
 * lists and the SysAdmin user table — contexts where the viewer routinely
 * shares no campaign with the person. That matches the GraphQL layer, where
 * User.avatarUrl is readable by any authenticated caller while email and
 * ban state go through canViewUserPrivateFields.
 */
export type UploadOwner =
  | {
      kind: "campaign";
      campaignId: string;
      /**
       * Set when the owning record has a visibility of its own. Membership is
       * the floor for every campaign file; a gate narrows it to whoever may
       * read that record, because a record is often hidden *after* players
       * have loaded its file and the file's path does not change when it is.
       */
      gate?: UploadGate;
    }
  | { kind: "avatar" };

/**
 * Uploaded files live under a directory named for whatever record they hang
 * off: an Entity, a Note, an Event, a Map, a Campaign (map images predating
 * KAN-52's move to per-Map ids), or a User for avatars.
 *
 * Map and User were once missing from this list, so every avatar and every
 * map image uploaded after that change resolved to nothing and was refused.
 * That failed closed, which is why it read as a broken image rather than a
 * leak — but it also meant the access-control path for two upload types had
 * never actually run. **Anything that gains an image column has to be added
 * here in the same change, with a test.**
 *
 * Lives in a module rather than beside the HTTP route it was written for
 * because it now has two callers with the same question and no room to
 * disagree: `uploadsStaticHandler` authorizing a request for
 * `/uploads/<ownerId>/…`, and `SharedImageService` refusing to mint a grant
 * over a file the sharing campaign does not own. A second copy of this list
 * would be a second, drifting access-control check.
 */
export class PrismaUploadOwnerLookup implements UploadOwnerLookup {
  /**
   * @param uploadUrl The `/uploads/<ownerId>/<file>` path being read, when
   * there is one. Only consulted for a campaign-owned directory, to find a map
   * image stored there before maps had ids of their own (see below).
   */
  async findOwner(
    ownerId: string,
    uploadUrl?: string,
  ): Promise<UploadOwner | null> {
    // Soft-deleted entities and notes own nothing: their files are no longer
    // reachable through any record, and serving them to whoever kept the URL
    // made deleting a note (or its portrait-bearing NPC) a delete in name only.
    const entity = await prisma.entity.findFirst({
      where: { id: ownerId, deletedAt: null },
      select: { campaignId: true, visibility: true, ownerUserId: true },
    });

    if (entity) {
      // The portrait follows the entity: an NPC switched to STORYTELLER after
      // players loaded it keeps the same portrait URL, and membership alone
      // would go on serving it.
      return {
        kind: "campaign",
        campaignId: entity.campaignId,
        gate: {
          kind: "entity",
          visibility: entity.visibility as EntityVisibility,
          ownerUserId: entity.ownerUserId,
        },
      };
    }

    const note = await prisma.note.findFirst({
      where: { id: ownerId, deletedAt: null },
      select: {
        campaignId: true,
        authorId: true,
        visibility: true,
        recipients: { select: { userId: true } },
      },
    });

    if (note) {
      // An attachment is as private as its note — a TARGETED handout's
      // attachments included, which would otherwise reach every member.
      return {
        kind: "campaign",
        campaignId: note.campaignId,
        gate: {
          kind: "note",
          authorId: note.authorId,
          visibility: note.visibility as NoteVisibility,
          recipientIds: note.recipients.map((recipient) => recipient.userId),
        },
      };
    }

    const event = await prisma.event.findUnique({
      where: { id: ownerId },
      select: { campaignId: true, visibility: true },
    });

    if (event) {
      // The illustration follows its event. Events start PUBLIC, so every
      // Player who loaded the timeline holds the image path; an event a
      // Storyteller later hides because it spoils something must take its
      // picture with it, as a hidden map or NPC does.
      return {
        kind: "campaign",
        campaignId: event.campaignId,
        gate: {
          kind: "event",
          visibility: event.visibility as EventVisibility,
        },
      };
    }

    const map = await prisma.map.findUnique({
      where: { id: ownerId },
      select: { campaignId: true, visibility: true },
    });

    if (map) {
      return {
        kind: "campaign",
        campaignId: map.campaignId,
        gate: {
          kind: "map",
          visibility: normalizeMapVisibility(String(map.visibility)),
        },
      };
    }

    const campaign = await prisma.campaign.findUnique({
      where: { id: ownerId },
      select: { id: true },
    });

    if (campaign) {
      // A campaign's directory holds its desktop background and, for maps
      // created before KAN-52 gave each map an id, that map's image: the
      // multiple-maps migration carried each old MapImage URL over unchanged.
      // Such a file is still a map image, so it is still gated by that map.
      const legacyMap = uploadUrl
        ? await prisma.map.findFirst({
            where: { campaignId: campaign.id, imageUrl: uploadUrl },
            select: { visibility: true },
          })
        : null;

      return legacyMap
        ? {
            kind: "campaign",
            campaignId: campaign.id,
            gate: {
              kind: "map",
              visibility: normalizeMapVisibility(String(legacyMap.visibility)),
            },
          }
        : { kind: "campaign", campaignId: campaign.id };
    }

    // A deleted account owns nothing, so its avatar is no longer served to
    // whoever kept the URL.
    const user = await prisma.user.findFirst({
      where: { id: ownerId, deletedAt: null },
      select: { id: true },
    });

    return user ? { kind: "avatar" } : null;
  }

  async campaignIdForUpload(ownerId: string): Promise<string | null> {
    const owner = await this.findOwner(ownerId);

    return owner?.kind === "campaign" ? owner.campaignId : null;
  }
}
