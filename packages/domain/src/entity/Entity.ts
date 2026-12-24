import { normalizeDisplayText } from "../shared/displayName";
import {
  assertUploadedFileUrl,
  isServableUploadedFileUrl,
  ValidationError,
} from "../shared";
import { EntityCategory, isEntityCategory } from "./EntityCategory";
import { EntityId } from "./EntityId";
import { EntityVisibility } from "./EntityVisibility";
import {
  assertDisplayName,
  assertOptionalText,
  assertTypeLabel,
} from "../shared/textRules";

// Plugin-contributed field values, keyed by EntityFieldSchema.key (see
// @campaignos/plugin-sdk's EntityExtension). This package can't import
// plugin-sdk (plugin-sdk already imports ValidationError from here, so the
// reverse would be circular), so validation at this layer is shape-only —
// a plain object of scalars/null, no schema awareness. Validating against a
// specific plugin's EntityExtension is EntityService's job, which depends
// on both this package and @campaignos/plugin-runtime. Structurally
// identical to plugin-sdk's `Record<string, EntityFieldValue>` by design,
// so callers pass one where the other is expected with no cast.
export type EntityExtensionValues = Record<
  string,
  string | number | boolean | null
>;

export interface CreateEntityProps {
  campaignId: string;
  type: string;
  category: EntityCategory;
  name: string;
  description?: string | null;
  icon?: string | null;
  image?: string | null;
  // Overrides the type-derived colour markers/territories fall back to on
  // the map (MapCanvas's colorForEntityType) — only meaningful for a
  // LOCATION/ORGANIZATION entity, but not enforced here since a colour set
  // before a category change (or on any other category) isn't harmful, just
  // unused until the entity becomes map-linkable.
  color?: string | null;
  visibility: EntityVisibility;
  isPlayerCharacter?: boolean;
  // Whether the entity is excluded from the relationship graph. Defaults to
  // hidden for everything except CHARACTER, so a campaign's graph starts
  // decluttered of items/locations/etc. rather than showing every entity —
  // see validateHiddenFromGraph for why CHARACTER can't opt into this.
  hiddenFromGraph?: boolean;
  // References a User (a campaign's members are identified by
  // (campaignId, userId), not a synthetic CampaignMember id — see
  // CampaignMemberMapper/the CampaignMember GraphQL resolver, which
  // synthesizes `id` as `${campaignId}:${userId}` for the same reason).
  // Resolving this to the owning CampaignMember is a cross-aggregate
  // question answered by EntityService, mirroring Marker.EntityId.
  ownerUserId?: string | null;
  extensionValues?: EntityExtensionValues | null;
  // Whether extensionValues are readable by PLAYER/OBSERVER roles. Only
  // meaningful for a non-CHARACTER entity — a CHARACTER's sheet is always
  // restricted to writer roles plus the owning player (see
  // canViewEntitySheet), so the flag is allowed but ignored there, the same
  // stance `color` takes on non-map-linkable categories.
  sheetPublic?: boolean;
}

export interface RehydrateEntityProps {
  id: EntityId;
  campaignId: string;
  type: string;
  category: EntityCategory;
  name: string;
  description: string | null;
  icon: string | null;
  image: string | null;
  color: string | null;
  visibility: EntityVisibility;
  isPlayerCharacter: boolean;
  hiddenFromGraph: boolean;
  ownerUserId: string | null;
  extensionValues: EntityExtensionValues;
  sheetPublic: boolean;
  createdAt: Date;
  updatedAt: Date;
  deletedAt: Date | null;
}

export class Entity {
  private constructor(
    private readonly idValue: EntityId,
    private readonly campaignIdValue: string,
    // Mutable via changeType — see the note there on why the plugin field
    // values have to be reconciled alongside it.
    private typeValue: string,
    private categoryValue: EntityCategory,
    private nameValue: string,
    private descriptionValue: string | null,
    private iconValue: string | null,
    private imageValue: string | null,
    private colorValue: string | null,
    private visibilityValue: EntityVisibility,
    private isPlayerCharacterValue: boolean,
    private hiddenFromGraphValue: boolean,
    private ownerUserIdValue: string | null,
    private extensionValuesValue: EntityExtensionValues,
    private sheetPublicValue: boolean,
    private readonly createdAtValue: Date,
    private updatedAtValue: Date,
    private deletedAtValue: Date | null,
  ) {
    this.validateName(nameValue);
    this.validateDescription(descriptionValue);
    this.validateType(typeValue);
    this.validateCategory(categoryValue);
    this.validateIsPlayerCharacter(isPlayerCharacterValue, categoryValue);
    this.validateHiddenFromGraph(hiddenFromGraphValue, categoryValue);
    this.validateOwnerUserId(ownerUserIdValue, isPlayerCharacterValue);
    // Validated here and not only in changeImage: `image` is part of
    // CreateEntityInput, so createEntity reached the column without ever
    // passing through changeImage — the write path an attacker would pick.
    // Every other field on this aggregate is already checked from the
    // constructor; this one was the omission.
    //
    // That means rehydrate validates it too, same as name/type/colour. A row
    // stored while the guard was missing, or written around the aggregate (the
    // scenario cloner inserts entity rows through Prisma directly), will now
    // fail to load rather than being served — which is the intended reading of
    // "this value is not one we are willing to render", and consistent with
    // how the aggregate already treats every other invalid stored field.
    this.validateImage(imageValue);
    this.validateColor(colorValue);
    this.validateExtensionValues(extensionValuesValue);
  }

  static create(props: CreateEntityProps): Entity {
    return new Entity(
      EntityId.create(),
      props.campaignId,
      // Stored trimmed, as rename/changeType already do — otherwise "Bob "
      // slips past the per-campaign unique-name check next to "Bob".
      props.type.trim(),
      props.category,
      normalizeDisplayText(props.name),
      props.description ?? null,
      props.icon ?? null,
      props.image ?? null,
      props.color ?? null,
      props.visibility,
      props.isPlayerCharacter ?? false,
      props.hiddenFromGraph ?? props.category !== EntityCategory.CHARACTER,
      props.ownerUserId ?? null,
      props.extensionValues ?? {},
      props.sheetPublic ?? false,
      new Date(),
      new Date(),
      null,
    );
  }

  static rehydrate(props: RehydrateEntityProps): Entity {
    return new Entity(
      props.id,
      props.campaignId,
      props.type,
      props.category,
      props.name,
      props.description,
      props.icon,
      // Dropped rather than rejected, unlike every other field here.
      //
      // The others were validated on the way in for as long as the column
      // has existed, so a stored value that fails them means the row was
      // corrupted and failing loudly is right. `image` is the exception: it
      // reached the column unchecked until the guard above was added, and
      // the scenario cloner writes rows through Prisma directly and passes a
      // URL it cannot copy through verbatim. So invalid values provably
      // exist, and throwing here would not protect anyone — it would make
      // the entity, and every campaign view listing it, fail to load.
      //
      // Nulling keeps the entity readable and still never serves the value.
      // Anything written from now on goes through the constructor or
      // changeImage and is refused at the source.
      Entity.isServableImage(props.image) ? props.image : null,
      props.color,
      props.visibility,
      props.isPlayerCharacter,
      props.hiddenFromGraph,
      props.ownerUserId,
      props.extensionValues,
      props.sheetPublic,
      props.createdAt,
      props.updatedAt,
      props.deletedAt,
    );
  }

  get Id(): EntityId {
    return this.idValue;
  }

  get CampaignId(): string {
    return this.campaignIdValue;
  }

  get Type(): string {
    return this.typeValue;
  }

  get Category(): EntityCategory {
    return this.categoryValue;
  }

  get Name(): string {
    return this.nameValue;
  }

  get Description(): string | null {
    return this.descriptionValue;
  }

  get Icon(): string | null {
    return this.iconValue;
  }

  get Image(): string | null {
    return this.imageValue;
  }

  get Color(): string | null {
    return this.colorValue;
  }

  get Visibility(): EntityVisibility {
    return this.visibilityValue;
  }

  get IsPlayerCharacter(): boolean {
    return this.isPlayerCharacterValue;
  }

  get HiddenFromGraph(): boolean {
    return this.hiddenFromGraphValue;
  }

  get OwnerUserId(): string | null {
    return this.ownerUserIdValue;
  }

  get ExtensionValues(): EntityExtensionValues {
    return { ...this.extensionValuesValue };
  }

  get SheetPublic(): boolean {
    return this.sheetPublicValue;
  }

  get CreatedAt(): Date {
    return this.createdAtValue;
  }

  get UpdatedAt(): Date {
    return this.updatedAtValue;
  }

  get DeletedAt(): Date | null {
    return this.deletedAtValue;
  }

  rename(name: string): void {
    const trimmed = normalizeDisplayText(name);

    this.validateName(name);

    this.nameValue = trimmed;
    this.updatedAtValue = new Date();
  }

  changeDescription(description: string | null): void {
    this.validateDescription(description);

    this.descriptionValue = description;
    this.updatedAtValue = new Date();
  }

  changeVisibility(visibility: EntityVisibility): void {
    this.visibilityValue = visibility;
    this.updatedAtValue = new Date();
  }

  // The type names the plugin extension whose fields make up this entity's
  // sheet, so changing it changes which extensionValues keys are meaningful.
  // Reconciling those is EntityService's job (it is the side that can read
  // the plugin registry) — the aggregate only guards the type itself.
  changeType(type: string): void {
    this.validateType(type);

    this.typeValue = type.trim();
    this.updatedAtValue = new Date();
  }

  changeCategory(category: EntityCategory): void {
    this.validateCategory(category);
    this.validateIsPlayerCharacter(this.isPlayerCharacterValue, category);

    // A CHARACTER can never be hidden from the graph — promoting into the
    // category must clear a hidden flag carried over from before, the same
    // way demoting out of CHARACTER clears the owner below.
    if (category === EntityCategory.CHARACTER) {
      this.hiddenFromGraphValue = false;
    }

    // sheetPublic means nothing on a CHARACTER (canViewEntitySheet ignores
    // it there) and decides who reads the sheet everywhere else. Crossing
    // the CHARACTER boundary in either direction starts it hidden: a flag
    // set on an item must not keep publishing a sheet that is now a
    // character's, and a latent one carried on a character must not publish
    // its sheet the moment it is demoted to an item.
    const crossesCharacter =
      (category === EntityCategory.CHARACTER) !==
      (this.categoryValue === EntityCategory.CHARACTER);
    if (crossesCharacter) {
      this.sheetPublicValue = false;
    }

    this.categoryValue = category;
    this.updatedAtValue = new Date();
  }

  changeIsPlayerCharacter(isPlayerCharacter: boolean): void {
    this.validateIsPlayerCharacter(isPlayerCharacter, this.categoryValue);

    this.isPlayerCharacterValue = isPlayerCharacter;
    // A non-PC can't have an owning member — clear it instead of leaving a
    // dangling link that validateOwnerUserId would then reject on the next
    // mutation. Losing PC status is a deliberate demotion, not an error.
    if (!isPlayerCharacter) {
      this.ownerUserIdValue = null;
    }
    this.updatedAtValue = new Date();
  }

  // Cross-aggregate validation (does this user exist and belong to this
  // entity's campaign) is a question for EntityService, mirroring
  // Marker.linkEntity/MarkerService.requireEntityInCampaign — this only
  // enforces the same-aggregate invariant that only a Player Character can
  // have an owner.
  linkOwner(ownerUserId: string | null): void {
    this.validateOwnerUserId(ownerUserId, this.isPlayerCharacterValue);

    this.ownerUserIdValue = ownerUserId;
    this.updatedAtValue = new Date();
  }

  changeHiddenFromGraph(hidden: boolean): void {
    this.validateHiddenFromGraph(hidden, this.categoryValue);

    this.hiddenFromGraphValue = hidden;
    this.updatedAtValue = new Date();
  }

  changeIcon(icon: string | null): void {
    this.iconValue = icon;
    this.updatedAtValue = new Date();
  }

  changeImage(image: string | null): void {
    this.validateImage(image);
    this.imageValue = image;
    this.updatedAtValue = new Date();
  }

  changeColor(color: string | null): void {
    this.validateColor(color);

    this.colorValue = color;
    this.updatedAtValue = new Date();
  }

  // Replaces the whole map — there's no per-field patch here, mirroring
  // every other change* setter. A caller that only wants to change one
  // plugin field must read ExtensionValues first and spread over it.
  setExtensionValues(values: EntityExtensionValues): void {
    this.validateExtensionValues(values);

    this.extensionValuesValue = { ...values };
    this.updatedAtValue = new Date();
  }

  // No category validation on purpose — a value set before a category change
  // (or on a CHARACTER, where canViewEntitySheet ignores it) isn't harmful,
  // just unused. Same stance as changeColor on non-map-linkable categories.
  changeSheetPublic(sheetPublic: boolean): void {
    this.sheetPublicValue = sheetPublic;
    this.updatedAtValue = new Date();
  }

  delete(): void {
    if (this.deletedAtValue !== null) {
      return;
    }

    this.deletedAtValue = new Date();
    this.updatedAtValue = this.deletedAtValue;
  }

  restore(): void {
    this.deletedAtValue = null;
    this.updatedAtValue = new Date();
  }

  isDeleted(): boolean {
    return this.deletedAtValue !== null;
  }

  private validateName(name: string): void {
    assertDisplayName(name, "Entity name");
  }

  private validateDescription(description: string | null): void {
    assertOptionalText(description, "Entity description");
  }

  private validateType(type: string): void {
    assertTypeLabel(type, "Entity type");
  }

  private validateCategory(category: EntityCategory): void {
    if (!isEntityCategory(category)) {
      throw new ValidationError("Entity category is invalid.");
    }
  }

  private validateIsPlayerCharacter(
    isPlayerCharacter: boolean,
    category: EntityCategory,
  ): void {
    if (isPlayerCharacter && category !== EntityCategory.CHARACTER) {
      throw new ValidationError(
        "Only a CHARACTER-category entity can be marked as a Player Character.",
      );
    }
  }

  private validateHiddenFromGraph(
    hidden: boolean,
    category: EntityCategory,
  ): void {
    if (hidden && category === EntityCategory.CHARACTER) {
      throw new ValidationError(
        "Character entities always appear in the relationship graph.",
      );
    }
  }

  private validateOwnerUserId(
    ownerUserId: string | null,
    isPlayerCharacter: boolean,
  ): void {
    if (ownerUserId !== null && !isPlayerCharacter) {
      throw new ValidationError(
        "Only a Player Character can have an owning campaign member.",
      );
    }
  }

  private validateColor(color: string | null): void {
    if (color === null) {
      return;
    }

    if (!/^#[0-9a-fA-F]{6}$/.test(color)) {
      throw new ValidationError(
        "Entity color must be a 6-digit hex code, e.g. #4287f5.",
      );
    }
  }

  // The image is a bare URL string rendered straight into an <img src> by
  // every client that shows this entity, so it is constrained to the only
  // value the product ever produces: an /uploads/… path from LocalImageStore.
  // See shared/uploadedFileUrl for why "any URL" is not an acceptable
  // superset of that, and for the `..` case the
  // charset alone still lets through.
  //
  // The length cap stays ahead of both checks: it's the cheap rejection for a
  // pathologically long value, and it keeps the stored column bounded.
  private validateImage(image: string | null): void {
    assertUploadedFileUrl(image, "Entity image");
  }

  /**
   * The same rule as validateImage, as a predicate — for rehydrate, which
   * drops a stored value it would refuse rather than failing the read. See
   * the comment at the rehydrate call site for why that one field differs.
   */
  private static isServableImage(image: string | null): boolean {
    return image === null || isServableUploadedFileUrl(image);
  }

  private validateExtensionValues(values: EntityExtensionValues): void {
    if (
      values === null ||
      typeof values !== "object" ||
      Array.isArray(values)
    ) {
      throw new ValidationError(
        "Entity extensionValues must be a plain object.",
      );
    }

    for (const [key, value] of Object.entries(values)) {
      if (
        value !== null &&
        typeof value !== "string" &&
        typeof value !== "number" &&
        typeof value !== "boolean"
      ) {
        throw new ValidationError(
          `Entity extensionValues.${key} must be a string, number, boolean, or null.`,
        );
      }
    }
  }
}
