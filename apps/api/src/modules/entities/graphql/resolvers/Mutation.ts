import {
  canActAsCharacterOwner,
  CampaignMember,
  Entity,
  EntityVisibility,
  ForbiddenError,
  hasPermission,
  OWNER_EDITABLE_ENTITY_FIELDS,
} from "@campaignos/domain";
import type { GraphQLContext } from "../../../../graphql/context";
import { toGraphQLError } from "../../../../graphql/errors";
import { requireWithinUploadRateLimit } from "../../../../graphql/rateLimitGuard";
import { replacedPortraitToDelete } from "../../application/portraitCleanup";
import { requireCurrentUser } from "../../../auth/graphql/guards";
import {
  requireCampaignBroadcaster,
  requireCampaignMember,
  requireCampaignWriter,
  requirePlayableCampaign,
} from "../../../campaignMembers/graphql/guards";
import { resolveBroadcastTargets } from "../../../campaignMembers/application/BroadcastTargetResolver";
import { requireEntityWriter } from "../guards";
import type {
  CreateEntityDto,
  UpdateEntityDto,
} from "../../application/EntityService";

// Who is acting on this entity: a campaign writer (full updateEntity), or
// the owning player of a Player Character (the narrow updateEntityAsOwner
// path — description/portrait/sheet only). Anyone else is refused with the
// same error requireCampaignWriter would have raised, so the owner path
// leaks nothing about which of the two checks failed.
async function resolveEntityActor(
  context: GraphQLContext,
  entity: Entity,
): Promise<{ kind: "writer" | "owner"; membership: CampaignMember }> {
  const membership = await requireCampaignMember(context, entity.CampaignId);

  if (hasPermission(membership.Role, "EDIT_ENTITY")) {
    return { kind: "writer", membership };
  }

  if (
    canActAsCharacterOwner(
      entity,
      membership.UserId.toString(),
      membership.Role,
    )
  ) {
    return { kind: "owner", membership };
  }

  throw new ForbiddenError(
    "Your role does not allow you to perform this action.",
  );
}

// `image` normally comes from uploadEntityImage, but the input takes any stored
// path. Naming one is a way to hand the file on, so the caller must be able to
// read it (SharedImageService.requireReadableUpload).
async function requireReadableImage(
  context: GraphQLContext,
  campaignId: string,
  image: string | null | undefined,
  membership: CampaignMember,
): Promise<void> {
  if (!image) {
    return;
  }
  await context.sharedImageService.requireReadableUpload(campaignId, image, {
    userId: membership.UserId.toString(),
    role: membership.Role,
  });
}

export interface ForceOpenEntityWindowTargetInput {
  allPlayers: boolean;
  userIds: string[];
}

export interface ForceOpenEntityWindowInput {
  campaignId: string;
  entityId: string;
  target: ForceOpenEntityWindowTargetInput;
}

/**
 * Resolves a `ForceOpenEntityWindowTargetInput` down to a concrete list of
 * recipient user ids.
 *
 * The rule itself lives in campaignMembers now — see
 * `resolveBroadcastTargets` for why "all players" is a static membership
 * decision (no presence tracking), why a Storyteller is never an implicit
 * recipient of their own broadcast, and why an explicit `userIds` list is
 * intersected with the real roster. This was one of three copies of it; the
 * fourth push feature (shared images) is what paid for the extraction.
 */
export function resolveForceOpenTargetUserIds(
  members: CampaignMember[],
  target: ForceOpenEntityWindowTargetInput,
): string[] {
  return resolveBroadcastTargets(members, target);
}

export const Mutation = {
  createEntity: async (
    _parent: unknown,
    args: { input: CreateEntityDto },
    context: GraphQLContext,
  ) => {
    try {
      const membership = await requireCampaignWriter(
        context,
        args.input.campaignId,
      );
      await requireReadableImage(
        context,
        args.input.campaignId,
        args.input.image,
        membership,
      );
      if (args.input.isPlayerCharacter) {
        // Scenario workspaces have no players — a PC there would be a
        // player-owned entity with nobody to own it.
        await requirePlayableCampaign(context, args.input.campaignId);
      }
      return await context.entityService.createEntity(args.input);
    } catch (error) {
      toGraphQLError(error);
    }
  },

  updateEntity: async (
    _parent: unknown,
    args: { input: UpdateEntityDto },
    context: GraphQLContext,
  ) => {
    try {
      requireCurrentUser(context);
      const entity = await context.entityService.getEntity(args.input.id);
      const actor = await resolveEntityActor(context, entity);

      if (actor.kind === "writer") {
        if (args.input.isPlayerCharacter) {
          await requirePlayableCampaign(context, entity.CampaignId);
        }
        if (args.input.image !== entity.Image) {
          await requireReadableImage(
            context,
            entity.CampaignId,
            args.input.image,
            actor.membership,
          );
        }
        const previousImage = entity.Image;
        const previousVisibility = entity.Visibility;
        const updated = await context.entityService.updateEntity(args.input);
        await deleteReplacedPortrait(
          context,
          previousImage,
          updated.Image,
          updated.Id.toString(),
        );
        await unpinNarrowedEntity(context, previousVisibility, updated);
        return updated;
      }

      // Owner path: the input must carry nothing beyond the owner-editable
      // allowlist. Checked against the raw keys actually present — an
      // explicit `name: null` is as much an attempt as a real value.
      const disallowed = Object.keys(args.input).filter(
        (key) =>
          key !== "id" &&
          !(OWNER_EDITABLE_ENTITY_FIELDS as readonly string[]).includes(key),
      );

      if (disallowed.length > 0) {
        throw new ForbiddenError(
          `Only a campaign writer may change: ${disallowed.join(", ")}.`,
        );
      }

      return await context.entityService.updateEntityAsOwner(
        {
          id: args.input.id,
          description: args.input.description,
          extensionValues: args.input.extensionValues,
          extensionValuesPatch: args.input.extensionValuesPatch,
        },
        actor.membership.UserId.toString(),
      );
    } catch (error) {
      toGraphQLError(error);
    }
  },

  deleteEntity: async (
    _parent: unknown,
    args: { id: string },
    context: GraphQLContext,
  ) => {
    try {
      const { entity } = await requireEntityWriter(context, args.id);
      await context.entityService.deleteEntity(args.id);
      // There is no undelete, so the portrait goes with the entity. It is
      // already refused once the entity is soft-deleted (the upload owner
      // lookup ignores deleted rows); this frees the disk too.
      await deleteReplacedPortrait(context, entity.Image, null, args.id);
      return true;
    } catch (error) {
      toGraphQLError(error);
    }
  },

  uploadEntityImage: async (
    _parent: unknown,
    args: { entityId: string; file: File },
    context: GraphQLContext,
  ) => {
    try {
      const currentUser = requireCurrentUser(context);
      const entity = await context.entityService.getEntity(args.entityId);
      // Writers and, for a Player Character, its owning player — a player
      // uploading their own PC's portrait is part of owning the sheet.
      await resolveEntityActor(context, entity);
      await requireWithinUploadRateLimit(context, currentUser.Id.toString());
      // Read before the upload, so two uploads racing each other can each
      // see the same previous image and leave one of the two new files
      // orphaned. Only disk: the orphan is under this entity's directory and
      // follows its visibility like any other portrait.
      const previousImage = entity.Image;
      const updated = await context.imageStorage.saveAndCommit(
        args.entityId,
        args.file,
        (path) => context.entityService.setEntityImage(args.entityId, path),
      );
      await deleteReplacedPortrait(
        context,
        previousImage,
        updated.Image,
        args.entityId,
      );
      return updated;
    } catch (error) {
      toGraphQLError(error);
    }
  },

  forceOpenEntityWindow: async (
    _parent: unknown,
    args: { input: ForceOpenEntityWindowInput },
    context: GraphQLContext,
  ) => {
    try {
      const { campaignId, entityId, target } = args.input;

      await requireCampaignBroadcaster(context, campaignId);

      // Reuse the existing entity-loading path (do not reinvent entity
      // loading) — this is the same service method the `entity`/`entities`
      // queries call.
      const entity = await context.entityService.getEntity(entityId);

      if (entity.CampaignId !== campaignId) {
        throw new ForbiddenError(
          "Entity does not belong to the given campaign.",
        );
      }

      const members =
        await context.campaignMemberService.listMembers(campaignId);
      const targetUserIds = resolveForceOpenTargetUserIds(members, target);

      // INTENTIONAL VISIBILITY BYPASS (KAN-132): a normal entity read
      // (`entity`/`entities`) runs the result through
      // `canViewEntity`/`filterEntitiesByAccess` so Players/Observers only
      // ever see PUBLIC entities (or their own PC). This mutation is a
      // deliberate, product-decided exception to that rule — a Storyteller
      // can force-reveal a STORYTELLER/PRIVATE-visibility entity by
      // explicitly choosing to broadcast it. `entity` above is published
      // as-is, with NO entity-level visibility filtering applied — do not
      // "fix" this by adding a filter here, and do not reintroduce it by
      // having the subscription resolver re-fetch via
      // `entityService.getEntity`/the `entity` query instead of trusting
      // this published payload. The one filter that DOES still apply is the
      // per-viewer sheet redaction in the Entity.extensionValues field
      // resolver: a force-revealed CHARACTER shows its name/description/
      // portrait to players, never its stats — the sheet-privacy rule is
      // harder than the reveal.
      context.pubSub.publish("entityWindowForceOpened", campaignId, {
        entity,
        targetUserIds,
      });

      return true;
    } catch (error) {
      toGraphQLError(error);
    }
  },
};

// Only after the row points at the new image (or none): deleting first
// would leave a broken portrait if the write then failed. Best effort — the
// write already succeeded, and a file left behind is the old behaviour.
// A replaced portrait used to stay on disk for good, still fetchable by
// anyone who kept its url (one swapped out because it spoiled something,
// say).
// An entity hidden from players stays pinned (`[[Name|entity:<id>]]`) in
// every shared note that linked it while it was PUBLIC, telling those notes'
// readers that a record by that name exists. The entity update has already
// committed, so a failure here is reported rather than turned into a refused
// update; the pins are re-checked on the next save of each note too.
async function unpinNarrowedEntity(
  context: GraphQLContext,
  previousVisibility: EntityVisibility,
  updated: Entity,
): Promise<void> {
  if (
    previousVisibility !== EntityVisibility.PUBLIC ||
    updated.Visibility === EntityVisibility.PUBLIC
  ) {
    return;
  }
  try {
    await context.noteService.reconcileBacklinkPins(updated.CampaignId, {
      entityId: updated.Id.toString(),
    });
  } catch (error) {
    console.error("Couldn't unpin a hidden entity from shared notes.", error);
  }
}

async function deleteReplacedPortrait(
  context: GraphQLContext,
  previous: string | null,
  next: string | null,
  entityId: string,
): Promise<void> {
  const stale = replacedPortraitToDelete(previous, next, entityId);
  if (!stale) {
    return;
  }
  try {
    await context.imageStorage.delete(stale);
  } catch {
    // See above: the update stands either way.
  }
}
