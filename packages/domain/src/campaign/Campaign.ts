import { normalizeDisplayText } from "../shared/displayName";
import { CampaignMember } from "../campaignMember";
import { Entity, EntityId } from "../entity";
import { ValidationError } from "../shared";
import { UserId } from "../user";
import { CampaignId } from "./CampaignId";
import { assertDisplayName, assertOptionalText } from "../shared/textRules";

// Window ids an owner may turn off for a campaign that doesn't need them
// (e.g. a one-shot with no relationship graph). Members and Theme aren't
// here: Members is the roster/identity window, Theme is already owner-only
// settings — neither is a "feature a campaign might not need".
export const TOGGLEABLE_WINDOW_IDS = [
  "sessions",
  "timeline",
  "notes",
  "relationships",
  "maps",
  "diceRolls",
  "explorer",
  "counters",
  "timers",
  "chat",
  "soundboard",
  // The web catalog has always offered Combat as a feature toggle; it was
  // missing here, so a campaign created with Combat off (create stored the
  // list unvalidated) could never save its settings again.
  "combat",
] as const;

export type ToggleableWindowId = (typeof TOGGLEABLE_WINDOW_IDS)[number];

// How the Combat window resolves an action: AUTOMATED lets the app roll
// attacks/damage/opposed reactions itself (the default, current behavior);
// MANUAL keeps the shared turn tracker/action log but leaves outcomes to the
// Storyteller's own judgment instead of an engine roll — for tables running
// house rules or a different system's combat entirely. A campaign setting
// (not per-plugin/per-encounter state) since it's a standing preference for
// how THIS table wants combat run, same tier as disabledWindows.
export const COMBAT_MODES = ["AUTOMATED", "MANUAL"] as const;

export type CombatMode = (typeof COMBAT_MODES)[number];

// Manifest ids are kebab-case (see @campaignos/plugin-sdk's
// validatePluginManifest); the domain only checks shape — whether the id
// names a registered plugin is the application layer's concern, same split
// as disabledWindows (shape here, catalog membership in the service).
const SYSTEM_ID_PATTERN = /^[a-z0-9]+(-[a-z0-9]+)*$/;
const SYSTEM_ID_MAX_LENGTH = 64;

// CAMPAIGN is a real table with players; SCENARIO is a private prep
// workspace — same shell, but player-facing features (invites, sessions,
// player characters, targeted visibility) are rejected while in it, and it
// exists to be cloned into fresh campaigns. Immutable after creation: a
// scenario becoming a live campaign (or vice versa) is a clone, never a
// flip, so member/session rows can't leak across the boundary.
export const CAMPAIGN_KINDS = ["CAMPAIGN", "SCENARIO"] as const;

export type CampaignKind = (typeof CAMPAIGN_KINDS)[number];

// Default length of a combat turn, in seconds, for this table's round clock —
// 0 meaning "this table doesn't time turns". Only a default: it pre-fills a
// new ROUND timer, and changing it later leaves an existing one alone, since
// retargeting a clock mid-fight is a `CampaignTimer` decision, not a settings
// one. Same tier as combatMode: a standing preference for how THIS table runs
// combat, which is why it lives on the campaign rather than on each timer.
export const MAX_COMBAT_TURN_SECONDS = 3_600;

export interface CreateCampaignProps {
  name: string;
  description?: string | null;
  disabledWindows?: string[];
  combatMode?: CombatMode;
  combatTurnSeconds?: number;
  // When true, a player-owner's sheet changes queue as SheetChangeRequests
  // for a writer role to review instead of applying directly. Same tier as
  // combatMode: a standing preference for how THIS table runs advancement.
  requireSheetApproval?: boolean;
  systemId?: string | null;
  kind?: CampaignKind;
}

export interface RehydrateCampaignProps {
  id: CampaignId;
  name: string;
  description: string | null;
  createdAt: Date;
  updatedAt: Date;
  archivedAt: Date | null;
  campaignMembers: CampaignMember[];
  entities: Entity[];
  disabledWindows: string[];
  combatMode: CombatMode;
  combatTurnSeconds: number;
  requireSheetApproval: boolean;
  systemId: string | null;
  kind: CampaignKind;
}

export class Campaign {
  private constructor(
    private readonly idValue: CampaignId,
    private nameValue: string,
    private descriptionValue: string | null,
    private readonly createdAtValue: Date,
    private updatedAtValue: Date,
    private archivedAtValue: Date | null,
    private readonly campaignMembersValue: CampaignMember[],
    private readonly entitiesValue: Entity[],
    private disabledWindowsValue: string[],
    private combatModeValue: CombatMode,
    private combatTurnSecondsValue: number,
    private requireSheetApprovalValue: boolean,
    private systemIdValue: string | null,
    private readonly kindValue: CampaignKind,
  ) {
    this.validateName(nameValue);
    this.validateDescription(descriptionValue);
    this.validateSystemId(systemIdValue);
    this.validateKind(kindValue);
    this.validateCombatTurnSeconds(combatTurnSecondsValue);
  }

  static create(props: CreateCampaignProps): Campaign {
    return new Campaign(
      CampaignId.create(),
      // Stored trimmed, as rename already does — "Masks " beside "Masks"
      // reads as a duplicate in every list even though names are no longer
      // unique.
      normalizeDisplayText(props.name),
      props.description ?? null,
      new Date(),
      new Date(),
      null,
      [],
      [],
      // Validated like setDisabledWindows. create used to store whatever the
      // caller sent, so "members" or a megabyte-long id went straight in.
      Campaign.normalizeDisabledWindows(props.disabledWindows ?? []),
      props.combatMode ?? "AUTOMATED",
      props.combatTurnSeconds ?? 0,
      props.requireSheetApproval ?? false,
      props.systemId ?? null,
      props.kind ?? "CAMPAIGN",
    );
  }

  static rehydrate(props: RehydrateCampaignProps): Campaign {
    return new Campaign(
      props.id,
      props.name,
      props.description,
      props.createdAt,
      props.updatedAt,
      props.archivedAt,
      props.campaignMembers,
      props.entities,
      props.disabledWindows,
      props.combatMode,
      props.combatTurnSeconds,
      props.requireSheetApproval,
      props.systemId,
      props.kind,
    );
  }

  get Id(): CampaignId {
    return this.idValue;
  }

  get Name(): string {
    return this.nameValue;
  }

  get Description(): string | null {
    return this.descriptionValue;
  }

  get CreatedAt(): Date {
    return this.createdAtValue;
  }

  get UpdatedAt(): Date {
    return this.updatedAtValue;
  }

  get ArchivedAt(): Date | null {
    return this.archivedAtValue;
  }

  rename(name: string): void {
    // GraphQL lets an optional input field be sent as an explicit null, and
    // the setters below are the first code to see it: without these checks a
    // null name or window list threw a TypeError (and a null flag reached
    // Prisma), both surfacing as a masked 500 instead of a validation error.
    Campaign.requireNonNull(name, "Campaign name");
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

  get DisabledWindows(): string[] {
    return [...this.disabledWindowsValue];
  }

  setDisabledWindows(windowIds: string[]): void {
    if (!Array.isArray(windowIds)) {
      throw new ValidationError("Disabled windows must be a list.");
    }
    this.disabledWindowsValue = Campaign.normalizeDisabledWindows(windowIds);
    this.updatedAtValue = new Date();
  }

  /**
   * Only toggleable window ids, deduplicated. The ids are caller-supplied, so
   * the error names at most a few of them and truncates each — echoing an
   * arbitrary input list back whole would let one request mint an
   * arbitrarily large error message.
   */
  private static normalizeDisabledWindows(windowIds: string[]): string[] {
    const invalid = windowIds.filter(
      (id) => !TOGGLEABLE_WINDOW_IDS.includes(id as ToggleableWindowId),
    );
    if (invalid.length > 0) {
      const shown = invalid
        .slice(0, 5)
        .map((id) => (id.length > 40 ? `${id.slice(0, 40)}…` : id));
      const more = invalid.length > shown.length ? ", …" : "";
      throw new ValidationError(
        `Cannot disable non-toggleable window(s): ${shown.join(", ")}${more}.`,
      );
    }

    return [...new Set(windowIds)];
  }

  get CombatMode(): CombatMode {
    return this.combatModeValue;
  }

  setCombatMode(mode: CombatMode): void {
    Campaign.requireNonNull(mode, "Combat mode");
    if (!COMBAT_MODES.includes(mode)) {
      throw new ValidationError(`Invalid combat mode: ${mode}.`);
    }

    this.combatModeValue = mode;
    this.updatedAtValue = new Date();
  }

  get CombatTurnSeconds(): number {
    return this.combatTurnSecondsValue;
  }

  setCombatTurnSeconds(seconds: number): void {
    Campaign.requireNonNull(seconds, "Combat turn length");
    this.validateCombatTurnSeconds(seconds);

    this.combatTurnSecondsValue = seconds;
    this.updatedAtValue = new Date();
  }

  get RequireSheetApproval(): boolean {
    return this.requireSheetApprovalValue;
  }

  setRequireSheetApproval(requireSheetApproval: boolean): void {
    if (typeof requireSheetApproval !== "boolean") {
      throw new ValidationError(
        "Require sheet approval must be true or false.",
      );
    }
    this.requireSheetApprovalValue = requireSheetApproval;
    this.updatedAtValue = new Date();
  }

  get SystemId(): string | null {
    return this.systemIdValue;
  }

  // Immutable on purpose — no setter. See CAMPAIGN_KINDS.
  get Kind(): CampaignKind {
    return this.kindValue;
  }

  get IsScenario(): boolean {
    return this.kindValue === "SCENARIO";
  }

  setSystemId(systemId: string | null): void {
    this.validateSystemId(systemId);

    this.systemIdValue = systemId;
    this.updatedAtValue = new Date();
  }

  archive(): void {
    if (this.archivedAtValue) {
      throw new ValidationError("Campaign is already archived.");
    }

    this.archivedAtValue = new Date();
  }

  private static requireNonNull(value: unknown, field: string): void {
    if (value === null || value === undefined) {
      throw new ValidationError(`${field} cannot be null.`);
    }
  }

  private validateName(name: string): void {
    assertDisplayName(name, "Campaign name");
  }

  private validateDescription(description: string | null): void {
    assertOptionalText(description, "Campaign description");
  }

  private validateKind(kind: CampaignKind): void {
    if (!CAMPAIGN_KINDS.includes(kind)) {
      throw new ValidationError(`Invalid campaign kind: ${kind}.`);
    }
  }

  private validateCombatTurnSeconds(seconds: number): void {
    if (
      !Number.isInteger(seconds) ||
      seconds < 0 ||
      seconds > MAX_COMBAT_TURN_SECONDS
    ) {
      throw new ValidationError(
        `Combat turn length must be a whole number of seconds between 0 and ${MAX_COMBAT_TURN_SECONDS}.`,
      );
    }
  }

  private validateSystemId(systemId: string | null): void {
    if (systemId === null) {
      return;
    }

    if (systemId.length > SYSTEM_ID_MAX_LENGTH) {
      throw new ValidationError(
        `System id cannot exceed ${SYSTEM_ID_MAX_LENGTH} characters.`,
      );
    }

    if (!SYSTEM_ID_PATTERN.test(systemId)) {
      throw new ValidationError(
        `System id must be kebab-case (e.g. "lanternfall"), got: ${systemId}.`,
      );
    }
  }

  addMember(member: CampaignMember): void {
    const existingMember = this.campaignMembersValue.find((m) =>
      m.UserId.equals(member.UserId),
    );

    if (existingMember) {
      throw new ValidationError(
        `User with ID ${member.UserId.toString()} is already a member of the campaign.`,
      );
    }

    this.campaignMembersValue.push(member);
  }

  removeMember(userId: UserId): void {
    const index = this.campaignMembersValue.findIndex((m) =>
      m.UserId.equals(userId),
    );

    if (index === -1) {
      throw new ValidationError(
        `User with ID ${userId.toString()} is not a member of the campaign.`,
      );
    }

    this.campaignMembersValue.splice(index, 1);
  }

  get Members(): CampaignMember[] {
    return [...this.campaignMembersValue];
  }

  addEntity(entity: Entity): void {
    const existingEntity = this.entitiesValue.find((e) =>
      e.Id.equals(entity.Id),
    );

    if (existingEntity) {
      throw new ValidationError(
        `Entity with ID ${entity.Id.toString()} already exists in the campaign.`,
      );
    }

    this.entitiesValue.push(entity);
  }

  removeEntity(entityId: EntityId): void {
    const index = this.entitiesValue.findIndex((e) => e.Id.equals(entityId));

    if (index === -1) {
      throw new ValidationError(
        `Entity with ID ${entityId.toString()} does not exist in the campaign.`,
      );
    }

    this.entitiesValue.splice(index, 1);
  }

  get Entities(): Entity[] {
    return [...this.entitiesValue];
  }
}
