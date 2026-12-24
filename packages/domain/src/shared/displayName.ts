/**
 * The one way a human-chosen name or title is cleaned before it is stored.
 *
 * `String.prototype.trim` only knows about whitespace, so a name made of a
 * zero-width space (U+200B), a word joiner (U+2060) or a Hangul filler
 * (U+3164) passed every "cannot be empty" check and rendered blank; and a
 * bidi override (U+202E) could make one member's display name read as
 * another's in chat. This:
 *
 * - NFC-normalizes, so a composed and a decomposed "é" are the same name;
 * - turns control characters (tab, newline, ...) into spaces;
 * - drops format characters, except the two joiners (U+200C/U+200D) that
 *   scripts and emoji sequences need between letters;
 * - trims whitespace and the invisible "blank" letters from both ends.
 *
 * So the usual `if (!normalized) throw` empty check now means what it says.
 */
const EDGE_BLANK = "[\\s\\u3164\\u115F\\u1160\\uFFA0\\u2800\\u200C\\u200D]+";
const EDGE_BLANK_RE = new RegExp(`^${EDGE_BLANK}|${EDGE_BLANK}$`, "gu");

export function normalizeDisplayText(raw: string): string {
  return raw
    .normalize("NFC")
    .replace(/\p{Cc}/gu, " ")
    .replace(/\p{Cf}/gu, (ch) => (ch === "‌" || ch === "‍" ? ch : ""))
    .replace(EDGE_BLANK_RE, "");
}

/**
 * Caller input as it may appear inside an error message: cut to `max`
 * characters. An error that echoes its input verbatim hands an
 * arbitrarily large value straight back to the client (and into logs) before
 * the length check that would have refused it has run.
 */
export function truncateForMessage(value: string, max = 60): string {
  return value.length > max ? `${value.slice(0, max)}…` : value;
}
