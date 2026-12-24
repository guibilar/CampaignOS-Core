import { ValidationError } from "../shared";
import { DiceRollId } from "./DiceRollId";
import { DiceRollVisibility } from "./DiceRollVisibility";
import { rollDice } from "./rollDice";

const MIN_DICE_SIDES = 2;
const MAX_DICE_SIDES = 1000;
const MIN_DICE_COUNT = 1;
// Also doubles as the cap on total dice rolled across every group combined,
// so a multi-group expression can't stack past a single group's worst case.
const MAX_DICE_COUNT = 100;
const MAX_GROUPS = 10;
// Keeps `total` (a non-null 32-bit GraphQL Int) representable: dice add at
// most 100 * 1000 on top of this.
const MAX_MODIFIER = 1_000_000;
const MAX_LABEL_LENGTH = 200;
// A roll kind is "<pluginId>:<kind>" — the plugin's own manifest id (which
// PluginManifest already constrains to lowercase/dashes) followed by the
// unqualified kind its RollKindDefinition declares.
const ROLL_KIND_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*:[A-Za-z][A-Za-z0-9]*$/;
const MAX_KIND_LENGTH = 100;
// Generous next to a label but far short of a blob: a roll kind's payload is
// the handful of values needed to re-read the roll (which skill, at what
// value, with how many bonus dice), not a place to park sheet state.
const MAX_METADATA_LENGTH = 4000;

export type DiceRollGroupSign = 1 | -1;

// One `NdM` term of a roll expression (e.g. the `3d10` or `2d6` in
// `3d10+1-2+7-2d6`), signed so a term after a `-` subtracts its dice from
// the total instead of adding them.
export interface DiceRollGroupInput {
  sides: number;
  count: number;
  sign?: DiceRollGroupSign;
}

export interface DiceRollGroupResult {
  sides: number;
  count: number;
  sign: DiceRollGroupSign;
  results: number[];
}

export interface RollDiceProps {
  campaignId: string;
  sessionId?: string | null;
  rollerUserId: string;
  entityId?: string | null;
  label?: string | null;
  // Names which registered plugin roll kind produced this roll, qualified as
  // "<pluginId>:<kind>". Null for an ad hoc roll composed by hand. This
  // aggregate validates only the SHAPE of these two — whether a given kind
  // is actually registered, and whether its payload means anything, is the
  // owning plugin's business, and packages/domain has no dependency on
  // plugin-sdk or plugin-runtime by design (apps/api checks registration).
  kind?: string | null;
  // That kind's own context payload as an opaque JSON string — the same
  // "this layer never inspects it" convention as PluginState.state. Null
  // whenever `kind` is.
  metadataJson?: string | null;
  groups: DiceRollGroupInput[];
  // Sum of every flat (non-dice) term in the expression, sign already
  // applied — e.g. `+1-2+7` in `3d10+1-2+7-2d6` collapses to modifier: 6,
  // since addition is commutative and this entity has no need to replay the
  // original term order.
  modifier?: number;
  visibility?: DiceRollVisibility;
  // Injectable so callers (and their tests) can pin the sequence instead of
  // depending on Math.random — see rollDice. Shared across every group, in
  // group order, so a fixed sequence still deterministically covers a
  // multi-group roll.
  rng?: () => number;
}

export interface RehydrateDiceRollProps {
  id: DiceRollId;
  campaignId: string;
  sessionId: string | null;
  rollerUserId: string;
  entityId: string | null;
  label: string | null;
  kind: string | null;
  metadataJson: string | null;
  groups: DiceRollGroupResult[];
  modifier: number;
  visibility: DiceRollVisibility;
  createdAt: Date;
}

export class DiceRoll {
  private constructor(
    private readonly idValue: DiceRollId,
    private readonly campaignIdValue: string,
    private readonly sessionIdValue: string | null,
    private readonly rollerUserIdValue: string,
    private readonly entityIdValue: string | null,
    private readonly labelValue: string | null,
    private readonly kindValue: string | null,
    private readonly metadataJsonValue: string | null,
    private readonly groupsValue: DiceRollGroupResult[],
    private readonly modifierValue: number,
    private readonly visibilityValue: DiceRollVisibility,
    private readonly createdAtValue: Date,
  ) {
    this.validateId(campaignIdValue, "Campaign id");
    if (sessionIdValue !== null) {
      this.validateId(sessionIdValue, "Session id");
    }
    this.validateId(rollerUserIdValue, "Roller user id");
    this.validateLabel(labelValue);
    this.validateKind(kindValue, metadataJsonValue);
    this.validateGroups(groupsValue);
  }

  static roll(props: RollDiceProps): DiceRoll {
    const shapes = props.groups.map((group) => ({
      sides: group.sides,
      count: group.count,
      sign: group.sign ?? 1,
    }));
    // Bounds first: rolling is one CSPRNG draw per die, so an unchecked
    // count of 2^31 would stall the process before the constructor's
    // validation ever got to refuse it.
    DiceRoll.validateGroupShapes(shapes);
    DiceRoll.validateModifier(props.modifier ?? 0);
    const groups = shapes.map((group) => ({
      ...group,
      results: rollDice(group.sides, group.count, props.rng),
    }));

    return new DiceRoll(
      DiceRollId.create(),
      props.campaignId,
      props.sessionId ?? null,
      props.rollerUserId,
      props.entityId ?? null,
      props.label ?? null,
      props.kind ?? null,
      props.metadataJson ?? null,
      groups,
      props.modifier ?? 0,
      props.visibility ?? DiceRollVisibility.PUBLIC,
      new Date(),
    );
  }

  static rehydrate(props: RehydrateDiceRollProps): DiceRoll {
    return new DiceRoll(
      props.id,
      props.campaignId,
      props.sessionId,
      props.rollerUserId,
      props.entityId,
      props.label,
      // `?? null` rather than passed straight through: a row persisted
      // before these columns existed maps to undefined, and "absent" and
      // "explicitly none" mean the same thing here.
      props.kind ?? null,
      props.metadataJson ?? null,
      props.groups,
      props.modifier,
      props.visibility,
      props.createdAt,
    );
  }

  get Id(): DiceRollId {
    return this.idValue;
  }

  get CampaignId(): string {
    return this.campaignIdValue;
  }

  get SessionId(): string | null {
    return this.sessionIdValue;
  }

  get RollerUserId(): string {
    return this.rollerUserIdValue;
  }

  get EntityId(): string | null {
    return this.entityIdValue;
  }

  get Label(): string | null {
    return this.labelValue;
  }

  get Kind(): string | null {
    return this.kindValue;
  }

  get MetadataJson(): string | null {
    return this.metadataJsonValue;
  }

  get Groups(): DiceRollGroupResult[] {
    return this.groupsValue.map((group) => ({
      ...group,
      results: [...group.results],
    }));
  }

  get Modifier(): number {
    return this.modifierValue;
  }

  // Derived, not stored on the entity — always the signed sum of every
  // group's persisted per-die results plus the flat modifier, so it can
  // never drift from them.
  get Total(): number {
    const diceTotal = this.groupsValue.reduce(
      (sum, group) =>
        sum + group.sign * group.results.reduce((s, result) => s + result, 0),
      0,
    );

    return diceTotal + this.modifierValue;
  }

  get Visibility(): DiceRollVisibility {
    return this.visibilityValue;
  }

  get CreatedAt(): Date {
    return this.createdAtValue;
  }

  private validateId(value: string, label: string): void {
    if (!value.trim()) {
      throw new ValidationError(`${label} is required.`);
    }
  }

  private validateLabel(label: string | null): void {
    if (label === null) {
      return;
    }

    if (label.length > MAX_LABEL_LENGTH) {
      throw new ValidationError(
        `Dice roll label cannot exceed ${MAX_LABEL_LENGTH} characters.`,
      );
    }
  }

  private validateKind(kind: string | null, metadataJson: string | null): void {
    if (kind === null) {
      // Metadata is a roll kind's payload — without a kind there is nothing
      // that knows how to read it, so it would be write-only storage.
      if (metadataJson !== null) {
        throw new ValidationError(
          "Dice roll metadata requires a roll kind to interpret it.",
        );
      }
      return;
    }

    if (kind.length > MAX_KIND_LENGTH || !ROLL_KIND_PATTERN.test(kind)) {
      throw new ValidationError(
        "Dice roll kind must be '<pluginId>:<kind>', e.g. 'lanternfall:skillCheck'.",
      );
    }

    if (metadataJson === null) {
      return;
    }

    if (metadataJson.length > MAX_METADATA_LENGTH) {
      throw new ValidationError(
        `Dice roll metadata cannot exceed ${MAX_METADATA_LENGTH} characters.`,
      );
    }

    // Parsed but not interpreted: this layer only guarantees that whatever
    // is stored can be read back as a JSON object at all, so a consumer's
    // parseMetadata never has to defend against a malformed string.
    let parsed: unknown;
    try {
      parsed = JSON.parse(metadataJson);
    } catch {
      throw new ValidationError("Dice roll metadata must be valid JSON.");
    }
    if (
      parsed === null ||
      typeof parsed !== "object" ||
      Array.isArray(parsed)
    ) {
      throw new ValidationError("Dice roll metadata must be a JSON object.");
    }
  }

  private validateGroups(groups: DiceRollGroupResult[]): void {
    DiceRoll.validateGroupShapes(groups);

    for (const group of groups) {
      if (group.results.length !== group.count) {
        throw new ValidationError(
          "Dice roll results must have exactly one entry per rolled die.",
        );
      }
    }
  }

  private static validateModifier(modifier: number): void {
    if (!Number.isInteger(modifier) || Math.abs(modifier) > MAX_MODIFIER) {
      throw new ValidationError(
        `Dice roll modifier must be an integer between -${MAX_MODIFIER} and ${MAX_MODIFIER}.`,
      );
    }
  }

  private static validateGroupShapes(
    groups: ReadonlyArray<{ sides: number; count: number; sign: number }>,
  ): void {
    if (groups.length < 1 || groups.length > MAX_GROUPS) {
      throw new ValidationError(
        `A roll must have between 1 and ${MAX_GROUPS} dice groups.`,
      );
    }

    let totalDiceCount = 0;

    for (const group of groups) {
      if (
        !Number.isInteger(group.sides) ||
        group.sides < MIN_DICE_SIDES ||
        group.sides > MAX_DICE_SIDES
      ) {
        throw new ValidationError(
          `Dice sides must be an integer between ${MIN_DICE_SIDES} and ${MAX_DICE_SIDES}.`,
        );
      }

      if (
        !Number.isInteger(group.count) ||
        group.count < MIN_DICE_COUNT ||
        group.count > MAX_DICE_COUNT
      ) {
        throw new ValidationError(
          `Dice count must be an integer between ${MIN_DICE_COUNT} and ${MAX_DICE_COUNT}.`,
        );
      }

      if (group.sign !== 1 && group.sign !== -1) {
        throw new ValidationError("Dice group sign must be 1 or -1.");
      }

      totalDiceCount += group.count;
    }

    if (totalDiceCount > MAX_DICE_COUNT) {
      throw new ValidationError(
        `Total dice rolled across all groups cannot exceed ${MAX_DICE_COUNT}.`,
      );
    }
  }
}
