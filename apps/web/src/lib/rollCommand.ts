const MIN_DICE_COUNT = 1;
const MAX_DICE_COUNT = 100;
const MIN_DICE_SIDES = 2;
const MAX_DICE_SIDES = 1000;
const MAX_DICE_GROUPS = 10;

export type RollTermSign = 1 | -1;

export interface ParsedRollGroup {
  sides: number;
  count: number;
  sign: RollTermSign;
}

export interface ParsedRollCommand {
  groups: ParsedRollGroup[];
  modifier: number;
  label: string | null;
}

export type ParseRollCommandResult =
  { ok: true; value: ParsedRollCommand } | { ok: false; error: string };

// A single `NdM` dice term or a flat integer term, each optionally preceded
// by a sign. `\d+d\d+` is tried before the flat-number fallback so "3d10"
// isn't parsed as the number 3 followed by a dangling "d10".
const TERM_TOKEN = /\d+d\d+|\d+/i;
const SIGNED_TERM = new RegExp(`([+-]?)(${TERM_TOKEN.source})`, "gi");
// The whole expression must be a run of signed terms with no gaps — this
// mirrors SIGNED_TERM but anchored, so a malformed expression (stray
// characters, a missing sign between terms) fails fast instead of silently
// dropping tokens.
const FULL_EXPRESSION = new RegExp(
  `^[+-]?(?:${TERM_TOKEN.source})(?:[+-](?:${TERM_TOKEN.source}))*$`,
  "i",
);
const DICE_TERM = /^(\d+)d(\d+)$/i;

// "3d10+1-2+7-2d6 Perception check" -> groups=[{count:3,sides:10,sign:1},
// {count:2,sides:6,sign:-1}], modifier=6 (the flat terms +1-2+7 summed,
// since addition is commutative and display order doesn't need to survive
// the round trip), label="Perception check". Modifier terms and label are
// both optional; label is everything after the first run of whitespace,
// verbatim.
export function parseRollCommand(input: string): ParseRollCommandResult {
  const trimmed = input.trim();
  const firstSpace = trimmed.search(/\s/);
  const expression = firstSpace === -1 ? trimmed : trimmed.slice(0, firstSpace);
  const label =
    firstSpace === -1 ? null : trimmed.slice(firstSpace).trim() || null;

  if (!expression || !FULL_EXPRESSION.test(expression)) {
    return {
      ok: false,
      error: 'Try something like "6d10+2 Perception check".',
    };
  }

  const groups: ParsedRollGroup[] = [];
  let modifier = 0;

  for (const match of expression.matchAll(SIGNED_TERM)) {
    const sign: RollTermSign = match[1] === "-" ? -1 : 1;
    const token = match[2];
    const diceMatch = token.match(DICE_TERM);

    if (diceMatch) {
      groups.push({
        count: Number(diceMatch[1]),
        sides: Number(diceMatch[2]),
        sign,
      });
    } else {
      modifier += sign * Number(token);
    }
  }

  if (groups.length < 1) {
    return {
      ok: false,
      error: 'Try something like "6d10+2 Perception check".',
    };
  }

  if (groups.length > MAX_DICE_GROUPS) {
    return {
      ok: false,
      error: `A roll can have at most ${MAX_DICE_GROUPS} dice groups.`,
    };
  }

  let totalDiceCount = 0;
  for (const group of groups) {
    if (group.count < MIN_DICE_COUNT || group.count > MAX_DICE_COUNT) {
      return {
        ok: false,
        error: `Dice count must be between ${MIN_DICE_COUNT} and ${MAX_DICE_COUNT}.`,
      };
    }

    if (group.sides < MIN_DICE_SIDES || group.sides > MAX_DICE_SIDES) {
      return {
        ok: false,
        error: `Dice sides must be between ${MIN_DICE_SIDES} and ${MAX_DICE_SIDES}.`,
      };
    }

    totalDiceCount += group.count;
  }

  if (totalDiceCount > MAX_DICE_COUNT) {
    return {
      ok: false,
      error: `Total dice rolled across all groups cannot exceed ${MAX_DICE_COUNT}.`,
    };
  }

  return { ok: true, value: { groups, modifier, label } };
}
