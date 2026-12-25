import {
  matchesRollShape,
  type RollDiceInput,
  type RollKindDefinition,
} from "@campaignos/plugin-sdk";
import {
  attributeLabel,
  isAttributeKey,
  ratingOf,
  type AttributeKey,
} from "../sheets/attributes";

export const SKILL_CHECK_KIND = "skillCheck";

/** What one point of Light adds to a check. */
export const LIGHT_BONUS = 3;

export const DIFFICULTIES = [
  { value: 9, label: "Easy" },
  { value: 12, label: "Standard" },
  { value: 15, label: "Hard" },
] as const;

export interface SkillCheckMetadata {
  attribute: AttributeKey;
  /** Null only as a viewer who may not read the sheet receives it. */
  rating: number | null;
  difficulty: number;
  spentLight: boolean;
}

const GROUPS = [{ count: 2, sides: 10 }];

function modifierOf({ rating, spentLight }: SkillCheckMetadata): number {
  return (rating ?? 0) + (spentLight ? LIGHT_BONUS : 0);
}

function parseMetadata(raw: unknown): SkillCheckMetadata | null {
  if (typeof raw !== "object" || raw === null) return null;
  const { attribute, rating, difficulty, spentLight } = raw as Record<
    string,
    unknown
  >;
  if (
    !isAttributeKey(attribute) ||
    !(rating === null || Number.isInteger(rating)) ||
    !DIFFICULTIES.some((option) => option.value === difficulty) ||
    typeof spentLight !== "boolean"
  ) {
    return null;
  }
  return {
    attribute,
    rating: rating as number | null,
    difficulty: difficulty as number,
    spentLight,
  };
}

/** A roll is always written with its rating. Only a redacted read lacks one. */
function parseWriteMetadata(raw: unknown): SkillCheckMetadata | null {
  const metadata = parseMetadata(raw);
  return metadata?.rating == null ? null : metadata;
}

/** The roll to ask the host for: two ten-sided dice plus the attribute. */
export function skillCheckRoll(metadata: SkillCheckMetadata): RollDiceInput {
  return {
    kind: SKILL_CHECK_KIND,
    label: attributeLabel(metadata.attribute),
    metadata,
    groups: GROUPS,
    modifier: modifierOf(metadata),
  };
}

/**
 * Two tens are a beacon and always succeed. Two ones gutter and always fail.
 * Any other roll succeeds when the total reaches the difficulty.
 */
export const skillCheckRollKind: RollKindDefinition<SkillCheckMetadata> = {
  kind: SKILL_CHECK_KIND,
  parseMetadata,
  parseWriteMetadata,
  // `describe` reads the outcome from the total, so it does not need the rating.
  redactMetadata: ({ metadata }) => ({ ...metadata, rating: null }),
  describe: ({ groups, total, metadata }) => {
    const dice = groups.flatMap((group) => group.results);
    const all = (face: number) =>
      dice.length === 2 && dice.every((die) => die === face);
    const tier = all(10)
      ? "critical"
      : all(1)
        ? "fumble"
        : total >= metadata.difficulty
          ? "success"
          : "failure";
    const outcome = {
      critical: "Beacon",
      success: "Success",
      failure: "Failure",
      fumble: "Gutter",
    }[tier];
    return {
      summary: attributeLabel(metadata.attribute),
      tier,
      detail: `${total} against ${metadata.difficulty} — ${outcome}`,
    };
  },
  validateWriteShape: (metadata, shape) =>
    matchesRollShape(shape, GROUPS, modifierOf(metadata)),
  verifySheetClaims: (metadata, sheet) =>
    ratingOf(sheet[metadata.attribute]) === metadata.rating &&
    (!metadata.spentLight || ratingOf(sheet.light) >= 1),
};
