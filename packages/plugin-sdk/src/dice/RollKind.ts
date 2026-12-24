import { ValidationError } from "@campaignos/domain";
import type { EntityFieldValue } from "../entity/EntityFieldSchema";
import type {
  DiceRollGroupInput,
  DiceRollGroupResult,
} from "@campaignos/domain";

// The unqualified half of a roll kind's id — the plugin's own manifest id is
// prepended by the host (see apps/web's qualifyRollKind), so a plugin never
// writes its own id and two plugins may both declare a "skillCheck".
const ROLL_KIND_PATTERN = /^[A-Za-z][A-Za-z0-9]*$/;

// A coarse, cross-system bucket a host surface can key a quick visual
// treatment off of — a mobile "roll just happened" banner's colour, a
// haptic pattern — without reproducing any plugin's own check math.
// Deliberately coarser than e.g. Lanternfall's 6-tier fumble/fail/regular/hard/
// extreme/critical scale: a plugin with finer tiers collapses them to these.
export type DiceRollOutcomeTier = "critical" | "success" | "failure" | "fumble";

// A persisted roll as its own kind sees it: the dice, plus that kind's
// already-parsed payload. `label` is present but rarely interesting for a
// kinded roll — it is a human note, not the roll's identity.
export interface RollKindView<TMetadata> {
  label: string | null;
  groups: DiceRollGroupResult[];
  modifier: number;
  total: number;
  metadata: TMetadata;
}

export interface RollKindDescription {
  // Short human-readable name for what was rolled — "Wits",
  // "Harm". Every surface shows this in place of
  // the roll's raw label. Mandatory: it is what makes a kind legible on a
  // surface that has no room (or no renderer) for anything richer.
  summary: string;
  // Null for a roll with no notion of succeeding or failing — a damage
  // roll, a consequence-table roll — rather than forcing one into a tier.
  tier: DiceRollOutcomeTier | null;
  // One-line elaboration for surfaces with room for it: "14 against 12
  // — Success".
  detail?: string;
}

// The dice a client asked for, as the host sees them before rolling: every
// group's sides, count and sign (defaulted to +1), plus the flat modifier
// (defaulted to 0). No faces — this is the request, not the result.
export interface RollKindShape {
  groups: { sides: number; count: number; sign: 1 | -1 }[];
  modifier: number;
}

/**
 * Normalizes a roll request — or a persisted roll, whose groups carry faces
 * too — to the RollKindShape a kind's write check compares against. Signs
 * and the modifier take the same defaults the domain gives them.
 */
export function rollKindShape(
  groups: readonly (DiceRollGroupInput | DiceRollGroupResult)[],
  modifier?: number | null,
): RollKindShape {
  return {
    groups: groups.map((group) => ({
      sides: group.sides,
      count: group.count,
      sign: group.sign ?? 1,
    })),
    modifier: modifier ?? 0,
  };
}

/**
 * Whether a roll's dice are exactly the expected groups, in order, with the
 * expected flat modifier. The comparison most write-shape checks need: a kind
 * that always rolls one known expression builds it and asks this.
 *
 * Accepts a persisted roll's groups as well as a request's, so describe() can
 * ask the same question of a stored row before reading its faces — a group
 * whose faces don't number its count fails the check rather than being read.
 */
export function matchesRollShape(
  actual: {
    groups: readonly (DiceRollGroupInput | DiceRollGroupResult)[];
    modifier?: number | null;
  },
  expectedGroups: readonly DiceRollGroupInput[],
  expectedModifier = 0,
): boolean {
  if ((actual.modifier ?? 0) !== expectedModifier) {
    return false;
  }
  if (actual.groups.length !== expectedGroups.length) {
    return false;
  }
  return actual.groups.every((group, index) => {
    const expected = expectedGroups[index]!;
    if (
      group.sides !== expected.sides ||
      group.count !== expected.count ||
      (group.sign ?? 1) !== (expected.sign ?? 1)
    ) {
      return false;
    }
    const results = (group as Partial<DiceRollGroupResult>).results;
    return results === undefined || results.length === group.count;
  });
}

/**
 * One kind of roll a plugin makes, and how to read it back.
 *
 * This is the whole contract. `describe` is mandatory and framework-free, so
 * it runs on the eager `Plugin` root export — which is what lets the desktop
 * dice log, the entity window's Rolls tab, the mobile drawer, the status-bar
 * banner and the roll haptics all agree about a roll without sharing a
 * component between them. A plugin that wants a richer row for its own kind
 * additionally registers a DICE_LOG_ENTRY component against the same `kind`
 * (see PluginUIRegistration.rollKind); that component is handed this
 * description alongside the parsed metadata, so it can present the outcome
 * differently but never contradict it.
 *
 * Building a roll is deliberately NOT part of this. The groups a kind needs
 * depend on values only the calling sheet has (a skill's current percentage,
 * how many bonus dice the player picked), so a `build` here would take an
 * untyped grab-bag and buy nothing. A kind owns interpretation, which is the
 * half that was being duplicated.
 */
export interface RollKindDefinition<TMetadata = Record<string, unknown>> {
  // Unqualified: "skillCheck", not "lanternfall:skillCheck".
  kind: string;
  // Narrows the persisted JSON — already JSON.parsed by the host, so this
  // only has to check shape — to this kind's payload. Returns null when it
  // doesn't match, which is how a roll written by an older version of the
  // plugin degrades to a plain row instead of throwing mid-render.
  parseMetadata: (raw: unknown) => TMetadata | null;
  describe: (roll: RollKindView<TMetadata>) => RollKindDescription;
  // Optional. What a viewer who may NOT read the rolling entity's sheet
  // receives in place of the stored payload. A roll's metadata often carries
  // sheet values (an attribute's rating), and the dice log is
  // shared by the whole table — without this, every Storyteller roll for an NPC
  // put that NPC's numbers in front of every player. Return a payload that
  // `parseMetadata` still accepts and that `describe` can still read the
  // outcome from (a kind redacting the value it computes the tier from
  // should carry the tier itself — which is why it is handed the whole roll,
  // dice included, not just the payload). The host serializes the result back
  // to JSON. Omitted = the payload is not sensitive and is served as stored.
  redactMetadata?: (roll: RollKindView<TMetadata>) => TMetadata;
  // Optional. Narrows a payload a client is WRITING, run by the host before a
  // roll is persisted; null refuses the roll. Omitted = parseMetadata.
  //
  // A kind whose `redactMetadata` replaces a value with the outcome it
  // produced must declare this, and it must refuse that redacted shape.
  // parseMetadata has to accept it (it is what a redacted viewer reads back),
  // and describe() trusts a recorded outcome over the dice — so accepting it
  // on write would let any member persist a miss that every surface describes
  // as a critical. Redaction is a read-path transformation, never a write. A
  // redactor that keeps describe() reading the outcome from the dice leaves nothing to forge and can omit this.
  parseWriteMetadata?: (raw: unknown) => TMetadata | null;
  // Optional. Whether the dice a client asked for are the dice this payload
  // describes, run by the host after the payload passes the write-time
  // parser; false refuses the roll. Omitted = any dice are accepted.
  //
  // describe() reads the outcome off the dice in the light of the payload —
  // "the total against the difficulty" — so a payload describing one roll
  // over dice of a different shape is a forgery the payload check alone
  // cannot see: two d1000 succeed at a 2d10 check every
  // time. A kind whose describe() assumes an expression should declare this
  // and require that expression (matchesRollShape covers the common case).
  validateWriteShape?: (metadata: TMetadata, shape: RollKindShape) => boolean;
  // Optional. Whether the sheet values a payload claims — the
  // rating a check was made with, say — are the
  // ones the rolling entity's sheet actually holds. Run by the host, after
  // the two checks above, for a roll by a member who may not edit the world
  // (a Player): they may only roll for a character they own, so the host
  // hands this that character's saved extensionValues. False refuses the
  // roll. Writers are trusted — a Storyteller rolls against whatever the scene
  // calls for — and so is a kind that omits this.
  //
  // validateWriteShape keeps the dice honest; this keeps the payload's
  // numbers honest. Without it a Player could log "Keen Eyes 99%" over
  // fair dice and every surface would describe the roll against 99. The
  // sheet is this plugin's own schema, so only the kind can read it — the
  // host never parses a plugin's sheet.
  //
  // A kind declaring this is only rollable by a non-writer when the roll is
  // linked to an entity (there is no sheet to check otherwise).
  verifySheetClaims?: (
    metadata: TMetadata,
    sheet: Readonly<Record<string, EntityFieldValue>>,
  ) => boolean;
}

/**
 * A payload a client is writing, as the kind's write-time parser reads it —
 * `parseWriteMetadata` when declared, `parseMetadata` otherwise. Null means
 * the host must refuse the roll.
 */
export function parseRollKindWriteMetadata(
  definition: RollKindDefinition,
  raw: unknown,
): Record<string, unknown> | null {
  return (definition.parseWriteMetadata ?? definition.parseMetadata)(raw);
}

/**
 * Whether a roll a client is writing has the dice its payload describes —
 * the kind's `validateWriteShape` when declared, true otherwise. Takes the
 * payload as the write-time parser returned it. False means the host must
 * refuse the roll.
 */
export function rollKindAcceptsWriteShape(
  definition: RollKindDefinition,
  metadata: Record<string, unknown>,
  shape: RollKindShape,
): boolean {
  return definition.validateWriteShape?.(metadata, shape) ?? true;
}

/** Whether a kind checks the sheet values its payloads claim. */
export function rollKindVerifiesSheetClaims(
  definition: RollKindDefinition,
): boolean {
  return definition.verifySheetClaims !== undefined;
}

/**
 * Whether a payload's sheet claims hold against the rolling entity's sheet —
 * the kind's `verifySheetClaims` when declared, true otherwise. Takes the
 * payload as the write-time parser returned it. False means the host must
 * refuse the roll.
 */
export function rollKindSheetClaimsHold(
  definition: RollKindDefinition,
  metadata: Record<string, unknown>,
  sheet: Readonly<Record<string, EntityFieldValue>>,
): boolean {
  return definition.verifySheetClaims?.(metadata, sheet) ?? true;
}

/**
 * Registers a roll kind on `Plugin.rollKinds`, keeping its payload fully
 * typed inside `parseMetadata`/`describe` while erasing that type at the
 * array boundary.
 *
 * The erasure is unavoidable rather than lazy: `Plugin.rollKinds` holds
 * kinds with different payload types side by side, and a
 * `RollKindDefinition<SkillCheckMetadata>` is assignable to no single
 * element type — `parseMetadata` returns the payload (covariant) while
 * `describe` accepts it (contravariant), so no choice of element type
 * satisfies both under strictFunctionTypes. Same situation as
 * PluginUIRegistration's mixed slot-props array, and the same answer: one
 * blessed cast here instead of one at every registration site.
 */
export function rollKind<TMetadata>(
  definition: RollKindDefinition<TMetadata>,
): RollKindDefinition {
  return definition as unknown as RollKindDefinition;
}

// Takes the structural minimum it actually inspects rather than a
// RollKindDefinition of some particular payload type, so it can validate any
// kind regardless of what its metadata looks like.
export function validateRollKindDefinition(definition: {
  kind: string;
  parseMetadata: unknown;
  describe: unknown;
  redactMetadata?: unknown;
  parseWriteMetadata?: unknown;
  validateWriteShape?: unknown;
  verifySheetClaims?: unknown;
}): void {
  if (!ROLL_KIND_PATTERN.test(definition.kind)) {
    throw new ValidationError(
      `Roll kind '${definition.kind}' must be alphanumeric, starting with a letter, and must not include the plugin id — the host adds that.`,
    );
  }

  if (typeof definition.parseMetadata !== "function") {
    throw new ValidationError(
      `Roll kind '${definition.kind}' must declare a parseMetadata function.`,
    );
  }

  if (typeof definition.describe !== "function") {
    throw new ValidationError(
      `Roll kind '${definition.kind}' must declare a describe function.`,
    );
  }

  // Optional, but when present the host calls it on every redacted read; a
  // non-function would throw there instead of here.
  if (
    definition.redactMetadata !== undefined &&
    typeof definition.redactMetadata !== "function"
  ) {
    throw new ValidationError(
      `Roll kind '${definition.kind}' declares a redactMetadata that is not a function.`,
    );
  }

  if (
    definition.parseWriteMetadata !== undefined &&
    typeof definition.parseWriteMetadata !== "function"
  ) {
    throw new ValidationError(
      `Roll kind '${definition.kind}' declares a parseWriteMetadata that is not a function.`,
    );
  }

  if (
    definition.validateWriteShape !== undefined &&
    typeof definition.validateWriteShape !== "function"
  ) {
    throw new ValidationError(
      `Roll kind '${definition.kind}' declares a validateWriteShape that is not a function.`,
    );
  }

  if (
    definition.verifySheetClaims !== undefined &&
    typeof definition.verifySheetClaims !== "function"
  ) {
    throw new ValidationError(
      `Roll kind '${definition.kind}' declares a verifySheetClaims that is not a function.`,
    );
  }
}
