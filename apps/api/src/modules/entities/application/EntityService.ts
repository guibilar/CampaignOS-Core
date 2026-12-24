import {
  canActAsCharacterOwner,
  normalizeDisplayText,
  truncateForMessage,
  Campaign,
  CampaignId,
  CampaignMemberRepository,
  CampaignRepository,
  Entity,
  EntityCategory,
  EntityExtensionValues,
  EntityFilter,
  EntityId,
  EntityRepository,
  EntityViewer,
  EntityVisibility,
  EventRepository,
  ForbiddenError,
  MARKER_LINKABLE_CATEGORIES,
  MarkerRepository,
  NoteLinkRepository,
  NotFoundError,
  RelationshipRepository,
  TagRepository,
  TERRITORY_LINKABLE_CATEGORIES,
  TerritoryRepository,
  UserId,
  ValidationError,
} from "@campaignos/domain";
import type {
  EntityExtensionValuesPatch,
  EntitySheetWrite,
  SheetChangeRequestRepository,
} from "@campaignos/domain";
import {
  EntityExtension,
  EntityFieldValue,
  validateEntityFieldValue,
  validateEntityFieldValues,
  validateImmutableFieldValues,
  validateStickyFieldValues,
} from "@campaignos/plugin-sdk";
import {
  findEntityExtension,
  PluginRegistry,
} from "@campaignos/plugin-runtime";

import { assertShallowJson } from "../../../shared/shallowJson";

export interface CreateEntityDto {
  campaignId: string;
  type: string;
  category: EntityCategory;
  name: string;
  description?: string | null;
  icon?: string | null;
  image?: string | null;
  color?: string | null;
  visibility: EntityVisibility;
  isPlayerCharacter?: boolean;
  hiddenFromGraph?: boolean;
  ownerUserId?: string | null;
  extensionValues?: Record<string, EntityFieldValue> | null;
  sheetPublic?: boolean;
}

export interface UpdateEntityDto {
  id: string;
  name?: string;
  // Changing the type swaps which plugin extension backs the entity's sheet.
  // Field values that the new type's schema doesn't define are dropped —
  // see reconcileExtensionValues.
  type?: string;
  category?: EntityCategory;
  description?: string | null;
  icon?: string | null;
  image?: string | null;
  color?: string | null;
  visibility?: EntityVisibility;
  isPlayerCharacter?: boolean;
  hiddenFromGraph?: boolean;
  ownerUserId?: string | null;
  extensionValues?: Record<string, EntityFieldValue> | null;
  // Only these keys, merged over the sheet as stored at the moment of the
  // write (under the sheet lock), instead of replacing the whole sheet. For a
  // writer touching a few fields of a sheet someone else may be editing at
  // the same time — the Combat window applying damage to a player's
  // character. Can't be combined with `extensionValues` or a type change.
  extensionValuesPatch?: Record<string, EntityFieldValue>;
  sheetPublic?: boolean;
}

/**
 * The only fields a player-owner may change on their own Player Character —
 * see updateEntityAsOwner. Kept structurally narrow (no name/visibility/
 * category/...) so the allowlist is the type, not a runtime check here;
 * the resolver additionally rejects a raw input carrying anything else
 * (OWNER_EDITABLE_ENTITY_FIELDS in @campaignos/domain).
 */
export interface OwnerUpdateEntityDto {
  id: string;
  description?: string | null;
  extensionValues?: Record<string, EntityFieldValue> | null;
  // As on UpdateEntityDto: only these keys, merged over the sheet as stored
  // when the write lands. A player saving their own sheet while a Storyteller's
  // damage lands no longer puts the old HP back.
  extensionValuesPatch?: Record<string, EntityFieldValue> | null;
}

/**
 * Ceiling on one entity's serialized plugin field values.
 *
 * The richest real sheet in the repo is Lanternfall's wayfarer,
 * which lands in the low kilobytes, so this is roughly an order of
 * magnitude of headroom — generous enough that no legitimate sheet meets
 * it, small enough that the column cannot be used as free storage.
 */
export const MAX_EXTENSION_VALUES_BYTES = 64 * 1024;

/**
 * Bounds on the any-member `entities(filter:)` argument. Each tag id becomes
 * a bound parameter and `nameContains` an ILIKE pattern, and neither was
 * limited at all.
 */
const MAX_FILTER_TAG_IDS = 100;
const MAX_FILTER_NAME_LENGTH = 255;
const MAX_FILTER_TYPE_LENGTH = 100;

function assertEntityFilterBounded(
  filter: EntityFilter | null | undefined,
): void {
  if (!filter) return;

  if (filter.tagIds && filter.tagIds.length > MAX_FILTER_TAG_IDS) {
    throw new ValidationError(
      `An entity filter cannot name more than ${MAX_FILTER_TAG_IDS} tags.`,
    );
  }

  if (
    filter.nameContains &&
    filter.nameContains.length > MAX_FILTER_NAME_LENGTH
  ) {
    throw new ValidationError(
      `An entity name filter cannot exceed ${MAX_FILTER_NAME_LENGTH} characters.`,
    );
  }

  if (filter.type && filter.type.length > MAX_FILTER_TYPE_LENGTH) {
    throw new ValidationError(
      `An entity type filter cannot exceed ${MAX_FILTER_TYPE_LENGTH} characters.`,
    );
  }
}

/** Sheet values are flat scalars; this is headroom, not a shape rule. */
const MAX_EXTENSION_VALUES_DEPTH = 8;

export interface EntityPageArgs {
  afterId?: string;
  limit: number;
}

export class EntityService {
  constructor(
    private readonly repository: EntityRepository,
    private readonly noteLinkRepository: NoteLinkRepository,
    private readonly campaignMemberRepository: CampaignMemberRepository,
    private readonly pluginRegistry: PluginRegistry,
    // Only deleteEntity touches these three: an entity is soft-deleted, so
    // the schema's ON DELETE CASCADE never runs and the rows referencing it
    // have to be cleared by hand. See deleteEntity.
    private readonly relationshipRepository: RelationshipRepository,
    private readonly tagRepository: TagRepository,
    private readonly eventRepository: EventRepository,
    // Read by createEntity/updateEntity/validateSheetValues (via
    // getCampaignSystemId) to gate a plugin-owned entity type against the
    // campaign's declared system, and by updateEntityAsOwner for the
    // requireSheetApproval decision (whether a player-owner's sheet write
    // applies directly or must go through a SheetChangeRequest).
    private readonly campaignRepository: CampaignRepository,
    // Read by assertSheetUnlocked: a pending player proposal locks the sheet
    // against direct writes until a writer approves or rejects it.
    private readonly sheetChangeRequestRepository: Pick<
      SheetChangeRequestRepository,
      "findPendingByEntity"
    >,
    // Read by updateEntity when the category changes: a marker or territory
    // already linked to the entity was checked against its category when the
    // link was made, and a later category change must not quietly leave that
    // link pointing at an entity the feature could never have been linked to.
    private readonly mapFeatureLinks?: {
      markers: Pick<MarkerRepository, "findByEntity">;
      territories: Pick<TerritoryRepository, "findByEntity">;
    },
  ) {}

  private async assertCategoryKeepsMapLinks(
    entityId: string,
    category: EntityCategory,
  ): Promise<void> {
    if (!this.mapFeatureLinks) {
      return;
    }
    const [markers, territories] = await Promise.all([
      MARKER_LINKABLE_CATEGORIES.includes(category)
        ? Promise.resolve([])
        : this.mapFeatureLinks.markers.findByEntity(entityId),
      TERRITORY_LINKABLE_CATEGORIES.includes(category)
        ? Promise.resolve([])
        : this.mapFeatureLinks.territories.findByEntity(entityId),
    ]);
    if (markers.length > 0 || territories.length > 0) {
      throw new ValidationError(
        "This entity is linked to map markers or territories that can't point at that category. Unlink them first.",
      );
    }
  }

  /**
   * While the owning player has a change request pending, the sheet is
   * frozen: approve applies the proposal wholesale (it is "the sheet as the
   * player wants it"), so any edit landing in between — a Storyteller applying
   * damage, say — would be silently reverted by the approval. Locking until
   * the request is decided is what keeps the proposal an accurate picture of
   * what it will replace. Only approval itself writes through the lock.
   */
  private async assertSheetUnlocked(entityId: string): Promise<void> {
    const pending =
      await this.sheetChangeRequestRepository.findPendingByEntity(entityId);

    if (pending) {
      throw new ValidationError(
        "This character's sheet is locked while a change request from its player is pending — approve or reject it first.",
      );
    }
  }

  // Unscoped by campaign system on purpose: callers that only need "does
  // *some* schema exist for this type" (reconcileExtensionValues,
  // previewTypeChange) aren't making an authorization decision, just
  // computing which keys a schema would recognize. Anything that *is* an
  // authorization decision goes through assertEntityTypeMatchesSystem below.
  private findExtension(entityType: string): EntityExtension | undefined {
    return findEntityExtension(this.pluginRegistry.list(), entityType)
      ?.extension;
  }

  // The gate for the plugin-leak bug: an entity type that belongs to a
  // plugin (e.g. Lanternfall's "Wayfarer") must only be usable in a campaign
  // that declares that plugin as its system. `systemId: null` ("core only",
  // per the campaign-creation UI's own label) permits no plugin type at all —
  // unlike findCombatPlugin's permissive null fallback, there is no
  // pre-systemId campaign behavior worth preserving here, since this is
  // exactly the leak being closed. A type no plugin declares (the common,
  // freeform "core" case) is always allowed, regardless of systemId.
  private assertEntityTypeMatchesSystem(
    entityType: string,
    systemId: string | null,
  ): EntityExtension | undefined {
    const lookup = findEntityExtension(this.pluginRegistry.list(), entityType);

    if (!lookup) {
      return undefined;
    }

    if (lookup.pluginId !== systemId) {
      throw new ValidationError(
        `Entity type '${truncateForMessage(entityType)}' belongs to a different campaign system and isn't available here.`,
      );
    }

    return lookup.extension;
  }

  // Reject rather than silently drop: values for a type with no registered
  // extension, or a type/category mismatch, are both caller errors worth
  // surfacing as BAD_USER_INPUT rather than losing data quietly.
  private validateExtensionValues(
    entityType: string,
    category: EntityCategory,
    values: Record<string, EntityFieldValue> | null | undefined,
    systemId: string | null,
  ): void {
    const extension = this.assertEntityTypeMatchesSystem(entityType, systemId);
    const hasValues = Boolean(values && Object.keys(values).length > 0);

    // validateEntityFieldValues below only walks the keys a schema declares,
    // so anything else in the payload reaches the Json column unexamined.
    // Rejecting unknown keys outright is not safe to do here: apps/web
    // round-trips an entity's whole extensionValues on some save paths (a
    // plugin sheet without the patch path), so an entity still carrying a
    // key from an older plugin schema would stop being savable at all.
    // Capping the serialized size bounds what an authenticated writer can
    // park in the row without touching which keys are legal.
    if (values) {
      // Before the stringify below, which recurses: a deeply nested value
      // would throw a RangeError there instead of a validation error. Sheet
      // values are flat scalars, so anything this deep is invalid anyway.
      assertShallowJson(
        values,
        MAX_EXTENSION_VALUES_DEPTH,
        "Plugin field values are nested too deeply.",
      );

      const size = JSON.stringify(values).length;

      if (size > MAX_EXTENSION_VALUES_BYTES) {
        throw new ValidationError(
          `Plugin field values are too large (${size} characters; the maximum is ${MAX_EXTENSION_VALUES_BYTES}).`,
        );
      }
    }

    if (hasValues && !extension) {
      throw new ValidationError(
        `Entity type '${truncateForMessage(entityType)}' has no registered plugin field schema.`,
      );
    }

    if (extension) {
      if (extension.category !== category) {
        throw new ValidationError(
          `Entity type '${truncateForMessage(entityType)}' must be category ${extension.category}.`,
        );
      }

      validateEntityFieldValues(extension, values ?? {});
    }
  }

  /**
   * Carries an entity's plugin field values across a type change, keeping
   * every key the new type's schema also defines and dropping the rest.
   *
   * extensionValues is keyed by EntityFieldSchema.key, and those keys are
   * only meaningful relative to one type's extension. An Wayfarer and an
   * NPC share most of their characteristics, so a straight wipe on every
   * type change would throw away a filled-in sheet for no reason; carrying
   * everything over would instead leave keys the new schema doesn't know
   * about, which validateExtensionValues rejects on the next save. Keeping
   * the intersection is what makes the change survivable in both directions.
   *
   * A type with no registered extension keeps nothing — there is no schema
   * to judge a key against.
   *
   * A shared key is kept only if its value is also valid under the new
   * type's field. Two types can declare the same key with different bounds
   * (Lanternfall's NPC allows STR up to 999, an Wayfarer only 99), and carrying
   * a monster's 150 across would make the type change itself fail
   * validation, while the preview — which reads this same function — had
   * promised the key would survive.
   */
  private reconcileExtensionValues(
    toType: string,
    values: EntityExtensionValues,
  ): Record<string, EntityFieldValue> {
    const extension = this.findExtension(toType.trim());

    if (!extension) {
      return {};
    }

    const fieldsByKey = new Map(
      extension.fields.map((field) => [field.key, field] as const),
    );

    return Object.fromEntries(
      Object.entries(values).filter(([key, value]) => {
        const field = fieldsByKey.get(key);
        if (!field) {
          return false;
        }
        try {
          validateEntityFieldValue(field, value);
          return true;
        } catch {
          return false;
        }
      }),
    );
  }

  private async getCampaignSystemId(
    campaignId: string,
  ): Promise<string | null> {
    const campaign = await this.campaignRepository.findById(
      CampaignId.fromString(campaignId),
    );
    return campaign?.SystemId ?? null;
  }

  async createEntity(dto: CreateEntityDto): Promise<Entity> {
    const exists = await this.repository.existsByName(
      dto.campaignId,
      normalizeDisplayText(dto.name),
    );

    if (exists) {
      throw new ValidationError(
        "An entity with this name already exists in this campaign.",
      );
    }

    if (dto.ownerUserId) {
      await this.requireMemberInCampaign(dto.ownerUserId, dto.campaignId);
    }

    // Validated against the type that will be stored. Entity.create trims
    // it, and the extension lookup matches exactly, so checking the raw
    // "Wayfarer " found no extension and skipped both the system gate
    // and the category check for an entity that then stored as one.
    const type = dto.type.trim();
    this.validateExtensionValues(
      type,
      dto.category,
      dto.extensionValues,
      await this.getCampaignSystemId(dto.campaignId),
    );

    const entity = Entity.create({ ...dto, type });

    await this.repository.create(entity);
    await this.dropOwnerWhoLeft(entity);

    return entity;
  }

  async updateEntity(
    dto: UpdateEntityDto,
    // Set only by SheetChangeRequestService.approve, the one write the lock
    // exists to wait for: the claim on that request, made in the same
    // transaction as this write.
    options: {
      applyingSheetChangeRequest?: Extract<
        EntitySheetWrite,
        { kind: "approve" }
      >;
    } = {},
  ): Promise<Entity> {
    assertNoNullForRequiredFields(dto);

    const entity = await this.repository.findById(EntityId.fromString(dto.id));

    if (!entity) {
      throw new NotFoundError("Entity not found.");
    }

    // Snapshotted before anything below mutates the aggregate — the
    // createOnly check further down needs the values as they were stored,
    // and the type-change branch replaces them in place.
    const storedExtensionValues = entity.ExtensionValues;

    // Fetched at most once, lazily — most updateEntity calls touch neither
    // `type` nor `extensionValues` and shouldn't pay for a campaign lookup
    // they don't need.
    let cachedSystemId: string | null | undefined;
    const getSystemId = async (): Promise<string | null> => {
      if (cachedSystemId === undefined) {
        cachedSystemId = await this.getCampaignSystemId(entity.CampaignId);
      }
      return cachedSystemId;
    };

    if (
      dto.name &&
      normalizeDisplayText(dto.name) !== entity.Name &&
      (await this.repository.existsByName(
        entity.CampaignId,
        normalizeDisplayText(dto.name),
      ))
    ) {
      throw new ValidationError(
        "An entity with this name already exists in this campaign.",
      );
    }

    if (dto.name !== undefined) {
      entity.rename(dto.name);
    }

    // Order matters when both fields change in the same call: category and
    // isPlayerCharacter validate against each other's *current* value
    // (Entity.changeCategory/changeIsPlayerCharacter), so applying them in
    // the wrong order can reject a transition that is valid end-to-end (e.g.
    // category CHARACTER->LOCATION + isPlayerCharacter true->false). Apply
    // whichever change moves toward the final isPlayerCharacter=false state
    // first, since false is always valid regardless of category.
    const finalIsPlayerCharacter =
      dto.isPlayerCharacter ?? entity.IsPlayerCharacter;

    if (
      dto.category !== undefined &&
      dto.category !== null &&
      dto.category !== entity.Category
    ) {
      await this.assertCategoryKeepsMapLinks(dto.id, dto.category);
    }

    const applyCategory = () => {
      if (dto.category !== undefined) {
        entity.changeCategory(dto.category);
      }
    };
    const applyIsPlayerCharacter = () => {
      if (dto.isPlayerCharacter !== undefined) {
        entity.changeIsPlayerCharacter(dto.isPlayerCharacter);
      }
    };

    if (finalIsPlayerCharacter) {
      applyCategory();
      applyIsPlayerCharacter();
    } else {
      applyIsPlayerCharacter();
      applyCategory();
    }

    // Category is fully settled by this point in both branches above, so an
    // explicit hiddenFromGraph is validated against the *new* category —
    // e.g. category CHARACTER->ITEM + hiddenFromGraph true in the same call
    // is accepted, since demotion already happened before this runs.
    if (dto.hiddenFromGraph !== undefined) {
      entity.changeHiddenFromGraph(dto.hiddenFromGraph);
    }

    // Applied last, once category/isPlayerCharacter have settled: linking a
    // non-null owner requires isPlayerCharacter to already be true, which
    // only holds once the ordering above has run.
    if (dto.ownerUserId !== undefined) {
      if (dto.ownerUserId) {
        await this.requireMemberInCampaign(dto.ownerUserId, entity.CampaignId);
      }
      entity.linkOwner(dto.ownerUserId);
    }

    if (dto.description !== undefined) {
      entity.changeDescription(dto.description);
    }

    if (dto.icon !== undefined) {
      entity.changeIcon(dto.icon);
    }

    if (dto.image !== undefined) {
      entity.changeImage(dto.image);
    }

    if (dto.color !== undefined) {
      entity.changeColor(dto.color);
    }

    if (dto.visibility !== undefined) {
      entity.changeVisibility(dto.visibility);
    }

    if (dto.sheetPublic !== undefined) {
      entity.changeSheetPublic(dto.sheetPublic);
    }

    // Runs after category has settled, because a type is only valid for the
    // category its extension declares — changing an Wayfarer (CHARACTER)
    // to a type registered under ITEM has to see the final category to judge
    // that. The values are reconciled against the new schema *before*
    // validation, or the keys the old type contributed would fail it.
    const typeChanged =
      dto.type !== undefined && dto.type.trim() !== entity.Type;

    const patch = dto.extensionValuesPatch;
    if (patch !== undefined) {
      if (typeof patch !== "object" || Array.isArray(patch)) {
        throw new ValidationError("extensionValuesPatch must be an object.");
      }
      if (dto.extensionValues !== undefined) {
        throw new ValidationError(
          "Send either extensionValues or extensionValuesPatch, not both.",
        );
      }
      if (typeChanged) {
        throw new ValidationError(
          "A type change rewrites the whole sheet — send extensionValues instead of extensionValuesPatch.",
        );
      }
    }

    // A type change rewrites the values too (reconcileExtensionValues), so it
    // is a sheet write as much as an explicit extensionValues is.
    const writesSheet =
      dto.extensionValues !== undefined || patch !== undefined || typeChanged;

    // Checked here for an early, cheap answer; the authoritative check runs
    // again inside the write's transaction (sheetWrite below).
    if (writesSheet && !options.applyingSheetChangeRequest) {
      await this.assertSheetUnlocked(entity.Id.toString());
    }

    // A category change alone has to answer to the type's extension too:
    // createEntity enforces `extension.category === category`, and an
    // Wayfarer saved as ITEM would refuse every later sheet save and
    // fall under the wrong sheet-visibility rule. Only the category is
    // checked here — re-validating untouched values would make an entity
    // carrying a key from an older schema unsavable for an unrelated edit.
    if (!typeChanged && dto.category !== undefined) {
      const extension = this.findExtension(entity.Type);
      if (extension && extension.category !== entity.Category) {
        throw new ValidationError(
          `Entity type '${entity.Type}' must be category ${extension.category}.`,
        );
      }
    }

    if (typeChanged) {
      entity.changeType(dto.type as string);
      entity.setExtensionValues(
        this.reconcileExtensionValues(entity.Type, entity.ExtensionValues),
      );
      // With an explicit sheet in the same call the carry-over is about to be
      // replaced, so it is the explicit values that get validated below —
      // checking the carry-over here would refuse a call that already supplies
      // the values the new type needs (a newly required field, say).
      if (dto.extensionValues === undefined) {
        this.validateExtensionValues(
          entity.Type,
          entity.Category,
          entity.ExtensionValues,
          await getSystemId(),
        );
      }
    }

    // An explicit extensionValues in the same call wins over the reconciled
    // carry-over above — the caller is stating the new sheet outright.
    let validateAgainstStoredSheet:
      ((stored: Record<string, EntityFieldValue>) => void) | undefined;
    if (dto.extensionValues !== undefined) {
      this.validateExtensionValues(
        entity.Type,
        entity.Category,
        dto.extensionValues,
        await getSystemId(),
      );
      // A createOnly answer is only immutable relative to the type that asked
      // the question. A type change has already run the stored values through
      // reconcileExtensionValues, which drops every key the new schema does
      // not declare — so after one the entity is genuinely being re-described
      // under a different schema, and holding it to the old type's answer
      // would leave a key it can no longer even see unchangeable.
      const extension = typeChanged
        ? undefined
        : this.findExtension(entity.Type);

      // An approved sheet change request is a writer's click applying a
      // player's content, so the player's limits still hold: a `sticky`
      // field the request would wind back stays refused (the request stays
      // PENDING, and reject is the way out). A writer's own write is free to
      // reset one — that is what `sticky` leaves them.
      const fromNonWriter = options.applyingSheetChangeRequest !== undefined;
      const checkAgainst = (
        ext: EntityExtension,
        stored: Record<string, EntityFieldValue>,
        next: Record<string, EntityFieldValue>,
      ) => {
        validateImmutableFieldValues(ext, stored, next);
        if (fromNonWriter) {
          validateStickyFieldValues(ext, stored, next);
        }
      };

      if (extension) {
        checkAgainst(
          extension,
          storedExtensionValues,
          dto.extensionValues ?? {},
        );
        // The check above is against the copy this request loaded; a patch
        // landing in between can have answered a createOnly field since.
        // Re-run it against the stored sheet under the row lock.
        const next = dto.extensionValues ?? {};
        validateAgainstStoredSheet = (stored) =>
          checkAgainst(extension, stored, next);
      }

      entity.setExtensionValues(dto.extensionValues ?? {});
    }

    // Validated against the merge with the sheet as stored when the write
    // lands, inside the repository's transaction — validating against the copy
    // loaded here would check a sheet that may no longer exist.
    let extensionValuesPatch: EntityExtensionValuesPatch | undefined;
    if (patch !== undefined) {
      const systemId = await getSystemId();
      const extension = this.findExtension(entity.Type);
      extensionValuesPatch = {
        patch,
        validate: (merged, stored) => {
          this.validateExtensionValues(
            entity.Type,
            entity.Category,
            merged,
            systemId,
          );
          if (extension) {
            validateImmutableFieldValues(extension, stored, merged);
          }
        },
      };
    }

    const sheetWrite: EntitySheetWrite | undefined =
      options.applyingSheetChangeRequest ??
      (writesSheet ? { kind: "unlocked" } : undefined);

    await this.repository.update(entity, {
      sheet: sheetWrite,
      extensionValuesPatch,
      ...(validateAgainstStoredSheet && sheetWrite
        ? { validateAgainstStoredSheet }
        : {}),
    });
    if (dto.ownerUserId) {
      await this.dropOwnerWhoLeft(entity);
    }

    return entity;
  }

  /**
   * Validation for a sheet write that changes only extensionValues — the
   * player-owner path below and SheetChangeRequestService (both at submit
   * time, so a player learns about a bad value immediately, and again at
   * approve time via updateEntity). Runs everything updateEntity's own
   * extensionValues branch runs when no type change is involved: plugin
   * schema + size cap (validateExtensionValues) and createOnly immutability
   * against the entity's stored values.
   */
  validateSheetValues(
    entity: Entity,
    values: Record<string, EntityFieldValue>,
    systemId: string | null,
  ): void {
    this.validateExtensionValues(
      entity.Type,
      entity.Category,
      values,
      systemId,
    );

    const extension = this.findExtension(entity.Type);

    if (extension) {
      validateImmutableFieldValues(extension, entity.ExtensionValues, values);
      // Both callers write on a non-writer's behalf (the owning player), so
      // a settled `sticky` field must come back unchanged.
      validateStickyFieldValues(extension, entity.ExtensionValues, values);
    }
  }

  /**
   * The player-owner's write path (KAN's "player owns their sheet"): only
   * the owning player of a Player Character gets here, and only for the
   * fields OwnerUpdateEntityDto carries — description and extensionValues.
   * Everything else on an entity stays writer-only (updateEntity).
   *
   * When the campaign requires sheet approval, the extensionValues half is
   * refused outright — the client is expected to submit a
   * SheetChangeRequest instead — so a stale client (or an MCP caller) can't
   * write around the queue. Description edits stay direct either way:
   * approval is about stats ("level up, adjustments and such"), not prose.
   */
  async updateEntityAsOwner(
    dto: OwnerUpdateEntityDto,
    actorUserId: string,
  ): Promise<Entity> {
    const entity = await this.repository.findById(EntityId.fromString(dto.id));

    if (!entity) {
      throw new NotFoundError("Entity not found.");
    }

    await this.requireCharacterOwner(entity, actorUserId);

    const patch = dto.extensionValuesPatch;
    if (patch !== undefined) {
      if (patch === null || typeof patch !== "object" || Array.isArray(patch)) {
        throw new ValidationError("extensionValuesPatch must be an object.");
      }
      if (dto.extensionValues !== undefined) {
        throw new ValidationError(
          "Send either extensionValues or extensionValuesPatch, not both.",
        );
      }
    }
    const writesSheet =
      dto.extensionValues !== undefined || patch !== undefined;

    let campaign: Campaign | null | undefined;

    if (writesSheet) {
      campaign = await this.campaignRepository.findById(
        CampaignId.fromString(entity.CampaignId),
      );

      if (campaign?.RequireSheetApproval) {
        throw new ForbiddenError(
          "This campaign requires sheet changes to be approved — submit a sheet change request instead.",
        );
      }

      // Approval mode can be switched off with a proposal still open; the
      // proposal still applies wholesale when decided, so it still locks.
      await this.assertSheetUnlocked(entity.Id.toString());
    }

    if (dto.description !== undefined) {
      entity.changeDescription(dto.description);
    }

    let validateAgainstStoredSheet:
      ((stored: Record<string, EntityFieldValue>) => void) | undefined;
    if (dto.extensionValues !== undefined) {
      const values = dto.extensionValues ?? {};

      this.validateSheetValues(entity, values, campaign?.SystemId ?? null);
      // Checked above against the copy this request loaded; a Storyteller's patch
      // landing in between can have answered a createOnly field since, and a
      // whole-sheet write from the player would then quietly overturn it.
      // Re-run against the stored sheet under the row lock, as updateEntity
      // does.
      const extension = this.findExtension(entity.Type);
      if (extension) {
        validateAgainstStoredSheet = (stored) => {
          validateImmutableFieldValues(extension, stored, values);
          validateStickyFieldValues(extension, stored, values);
        };
      }
      entity.setExtensionValues(values);
    }

    // Validated against the merge with the sheet as stored when the write
    // lands, as updateEntity's own patch is.
    let extensionValuesPatch: EntityExtensionValuesPatch | undefined;
    if (patch) {
      const systemId = campaign?.SystemId ?? null;
      const extension = this.findExtension(entity.Type);
      extensionValuesPatch = {
        patch,
        validate: (merged, stored) => {
          this.validateExtensionValues(
            entity.Type,
            entity.Category,
            merged,
            systemId,
          );
          if (extension) {
            validateImmutableFieldValues(extension, stored, merged);
            validateStickyFieldValues(extension, stored, merged);
          }
        },
      };
    }

    await this.repository.update(entity, {
      sheet: writesSheet ? { kind: "unlocked" } : undefined,
      extensionValuesPatch,
      ...(validateAgainstStoredSheet ? { validateAgainstStoredSheet } : {}),
    });

    return entity;
  }

  /**
   * The extensionValues keys a type change would discard, for a caller that
   * wants to warn before committing to it. Read-only — changing the type is
   * still updateEntity's job.
   */
  async previewTypeChange(
    id: string,
    toType: string,
  ): Promise<{ keptKeys: string[]; droppedKeys: string[] }> {
    const entity = await this.repository.findById(EntityId.fromString(id));

    if (!entity) {
      throw new NotFoundError("Entity not found.");
    }

    const kept = this.reconcileExtensionValues(toType, entity.ExtensionValues);
    const keptKeys = Object.keys(kept);
    const droppedKeys = Object.keys(entity.ExtensionValues).filter(
      (key) => !keptKeys.includes(key),
    );

    return { keptKeys, droppedKeys };
  }

  /**
   * Soft-deletes the entity and clears everything that pointed at it.
   *
   * The soft delete is what makes the cleanup necessary: `deletedAt` is set
   * rather than the row being removed, so none of the schema's
   * `onDelete: Cascade` rules fire, and every referencing row stays live
   * and pointing at an entity that no longer resolves. Without this the
   * relationship graph keeps drawing edges to a deleted node.
   *
   * Markers, Territories and DiceRolls are deliberately left alone — those
   * are `onDelete: SetNull` references whose resolvers already treat
   * `entity` as nullable, so a marker survives the deletion of the location
   * it named, which is the behaviour we want.
   */
  async deleteEntity(id: string): Promise<void> {
    const entity = await this.repository.findById(EntityId.fromString(id));

    if (!entity) {
      throw new NotFoundError("Entity not found.");
    }

    entity.delete();

    // One transaction rather than five sequential writes. Stamping deletedAt
    // and then clearing the referencing rows in separate commits left a window
    // in which a deleted entity still had live participations, tags and links —
    // and Event.participants rendered it, sheet included.
    await this.repository.softDeleteWithCascade(entity);
  }

  // Nullable counterpart to getEntity, for callers holding a reference that
  // may no longer resolve. Entities are soft-deleted (deletedAt) and
  // findById filters those out, so a Marker/Territory entityId outlives the
  // entity it points at by design — the database's ON DELETE SET NULL only
  // fires on a hard delete. Mirrors SessionService.findSession.
  /** `findEntity` for many ids in one read, keyed by id. */
  async findEntities(ids: string[]): Promise<Map<string, Entity>> {
    const entities = await this.repository.findByIds(
      ids.map((id) => EntityId.fromString(id)),
    );

    return new Map(entities.map((entity) => [entity.Id.toString(), entity]));
  }

  async findEntity(id: string): Promise<Entity | null> {
    return this.repository.findById(EntityId.fromString(id));
  }

  async getEntity(id: string): Promise<Entity> {
    const entity = await this.repository.findById(EntityId.fromString(id));

    if (!entity) {
      throw new NotFoundError("Entity not found.");
    }

    return entity;
  }

  async setEntityImage(id: string, image: string): Promise<Entity> {
    const entity = await this.repository.findById(EntityId.fromString(id));

    if (!entity) {
      throw new NotFoundError("Entity not found.");
    }

    entity.changeImage(image);

    await this.repository.update(entity);

    return entity;
  }

  /**
   * One page of the entities `viewer` may see, oldest first. Visibility is
   * applied by the repository before the page limit, so a short page (fewer
   * than `limit`) is the end of the list.
   */
  async listVisibleEntities(
    campaignId: string,
    viewer: EntityViewer,
    page: EntityPageArgs,
    filter?: EntityFilter | null,
  ): Promise<Entity[]> {
    assertEntityFilterBounded(filter);

    return this.repository.findVisiblePage({
      campaignId,
      viewer,
      filter,
      ...page,
    });
  }

  /** Ids of every entity `viewer` may see (uncapped; see the repository). */
  async listVisibleEntityIds(
    campaignId: string,
    viewer: EntityViewer,
  ): Promise<Set<string>> {
    return new Set(await this.repository.findVisibleIds(campaignId, viewer));
  }

  // A CampaignMember has no synthetic id — it's identified by
  // (campaignId, userId) everywhere in this codebase (see
  // CampaignMemberRepository) — so "does this owner belong to this
  // entity's campaign" is answered by the same lookup used elsewhere,
  // not a separate id-based fetch.
  /**
   * The owner path's own check, so every caller (the MCP path included) gets
   * it: the owning player, still holding the PLAYER role. Ownership survives
   * a demotion to OBSERVER, and must not keep write access with it.
   */
  async requireCharacterOwner(entity: Entity, userId: string): Promise<void> {
    const member = await this.campaignMemberRepository.findByCampaignAndUser(
      entity.CampaignId,
      UserId.fromString(userId),
    );

    if (!member || !canActAsCharacterOwner(entity, userId, member.Role)) {
      throw new ForbiddenError(
        "Only the owning player may edit this character.",
      );
    }
  }

  /**
   * Undoes an owner link whose member was removed while this request ran.
   *
   * requireMemberInCampaign checks on a read taken before the write, and a
   * removal committing in between cleared the campaign's characters for that
   * member *before* this write landed — leaving a non-member owning the
   * character, which a re-invite would turn back into write access. Re-read
   * after the write: a removal that commits later clears this write itself
   * (PrismaCampaignMemberRepository.delete), so the only window left is the
   * one this closes.
   */
  private async dropOwnerWhoLeft(entity: Entity): Promise<void> {
    const ownerUserId = entity.OwnerUserId;
    if (!ownerUserId) {
      return;
    }

    const member = await this.campaignMemberRepository.findByCampaignAndUser(
      entity.CampaignId,
      UserId.fromString(ownerUserId),
    );
    if (member) {
      return;
    }

    entity.linkOwner(null);
    await this.repository.update(entity);
  }

  private async requireMemberInCampaign(
    userId: string,
    campaignId: string,
  ): Promise<void> {
    const member = await this.campaignMemberRepository.findByCampaignAndUser(
      campaignId,
      UserId.fromString(userId),
    );

    if (!member) {
      throw new NotFoundError(
        "Owner must be a member of this entity's campaign.",
      );
    }
  }
}

// UpdateEntityInput's fields are all nullable in GraphQL (omitted means
// "unchanged"), but these have no "cleared" state: an explicit null used to
// reach rename()/trim() as a TypeError, or Prisma as a NOT NULL violation —
// either way an opaque internal error instead of a usable message.
const NON_NULLABLE_UPDATE_FIELDS = [
  "name",
  "type",
  "category",
  "visibility",
  "isPlayerCharacter",
  "hiddenFromGraph",
  "sheetPublic",
  "extensionValuesPatch",
] as const;

function assertNoNullForRequiredFields(dto: UpdateEntityDto): void {
  const nulled = NON_NULLABLE_UPDATE_FIELDS.filter(
    (field) => (dto as unknown as Record<string, unknown>)[field] === null,
  );

  if (nulled.length > 0) {
    throw new ValidationError(
      `${nulled.join(", ")} cannot be null — omit a field to leave it unchanged.`,
    );
  }
}
