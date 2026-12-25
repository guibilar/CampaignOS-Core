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

// A single `NdM` dice term or a flat integer term. The count is optional
// ("d20" is one die, the way everybody writes it). Dice are tried before the
// flat-number fallback so "3d10" isn't parsed as the number 3 followed by a
// dangling "d10".
const TERM = "(?:\\d*d\\d+|\\d+)";
// Phones and word processors type a dash or a true minus for "-". An em dash
// is left out: people write it before a label.
const SIGN = "[+\\-\u2010-\u2013\u2212]";
const SIGNED_TERM = new RegExp(`(${SIGN}?)\\s*(${TERM})`, "gi");
// The leading run of terms, each after the first joined by a sign that may
// have spaces around it ("1d20 + 5"). It must end at whitespace or at the end
// of the input, so a malformed expression ("6d10x", "1d20+") fails fast
// instead of silently dropping tokens, while a label that merely starts with
// a sign and a number ("1d20 +2nd attack") stays a label.
const LEADING_EXPRESSION = new RegExp(
  `^${SIGN}?\\s*${TERM}(?:\\s*${SIGN}\\s*${TERM}(?=\\s|${SIGN}|$))*(?=\\s|$)`,
  "i",
);
const DICE_TERM = /^(\d*)d(\d+)$/i;

const UNREAD_ARITHMETIC = new RegExp(
  `^(?:(?:${SIGN}|\\s)+|(?:${SIGN}|[*/x\u00d7\u00f7\\s])+\\d+(?=\\s|$).*)$`,
  "i",
);

const USAGE_ERROR = 'Try something like "6d10+2 Perception check".';

// "3d10 + 1-2+7-2d6 Perception check" -> groups=[{count:3,sides:10,sign:1},
// {count:2,sides:6,sign:-1}], modifier=6 (the flat terms +1-2+7 summed,
// since addition is commutative and display order doesn't need to survive
// the round trip), label="Perception check". Modifier terms and label are
// both optional; label is everything after the last term, verbatim.
export function parseRollCommand(input: string): ParseRollCommandResult {
  const trimmed = input.trim();
  const expression = trimmed.match(LEADING_EXPRESSION)?.[0];

  if (!expression) {
    return { ok: false, error: USAGE_ERROR };
  }

  const label = trimmed.slice(expression.length).trim() || null;

  // A sign left over with nothing after it is an unfinished modifier, and an
  // operator before a number ("2d6 * 2") is arithmetic this can't do. As a
  // label, either would log a roll that looks as if it had counted.
  if (label && UNREAD_ARITHMETIC.test(label)) {
    return { ok: false, error: USAGE_ERROR };
  }

  const groups: ParsedRollGroup[] = [];
  let modifier = 0;

  for (const match of expression.matchAll(SIGNED_TERM)) {
    const sign: RollTermSign = match[1] === "" || match[1] === "+" ? 1 : -1;
    const token = match[2];
    const diceMatch = token.match(DICE_TERM);

    if (diceMatch) {
      groups.push({
        count: diceMatch[1] === "" ? 1 : Number(diceMatch[1]),
        sides: Number(diceMatch[2]),
        sign,
      });
    } else {
      modifier += sign * Number(token);
    }
  }

  if (groups.length < 1) {
    return { ok: false, error: USAGE_ERROR };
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
