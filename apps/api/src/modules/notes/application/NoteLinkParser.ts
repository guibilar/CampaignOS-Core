import {
  createWikiLinkPattern,
  MAX_WIKI_LINK_LABEL_LENGTH,
  splitMarkdownCodeRegions,
} from "@campaignos/domain";

export interface ParsedNoteLink {
  label: string;
  explicitTargetType?: "entity" | "note";
  explicitTargetId?: string;
}

/** Hard cap on links returned from a single note — bounds downstream resolution. */
export const MAX_NOTE_LINKS = 200;

/**
 * The syntax itself — bounds, rationale and all — lives in @campaignos/domain
 * so the web viewer's renderer matches this parser by construction rather than
 * by a comment asking the next editor to remember. See WikiLinkPattern.ts for
 * why every scanning piece is length-bounded.
 */
const LINK_PATTERN = createWikiLinkPattern();

/**
 * Extracts wiki-style `[[Label]]` / `[[Label|entity:<id>]]` / `[[Label|note:<id>]]`
 * references from Note content. Resolution against real Entities/Notes happens
 * downstream — this only parses the raw syntax.
 */
export function parseNoteLinks(content: string): ParsedNoteLink[] {
  const links: ParsedNoteLink[] = [];

  // Code spans and fenced blocks are skipped, exactly as the web viewer skips
  // them when rendering: a `[[link]]` there is text the reader sees verbatim,
  // and a backlink to it pointed at something nobody could click.
  for (const match of proseMatches(content)) {
    const [, rawLabel, explicitTargetType, rawExplicitTargetId] = match;

    const label = rawLabel.trim();

    // Skip a match whose label is empty (e.g. `[[   ]]`) or implausibly long.
    if (label.length === 0 || label.length > MAX_WIKI_LINK_LABEL_LENGTH) {
      continue;
    }

    const explicitTargetId = rawExplicitTargetId?.trim();

    links.push({
      label,
      explicitTargetType: explicitTargetType as "entity" | "note" | undefined,
      explicitTargetId:
        explicitTargetId && explicitTargetId.length > 0
          ? explicitTargetId
          : undefined,
    });

    if (links.length >= MAX_NOTE_LINKS) {
      break;
    }
  }

  return links;
}

function* proseMatches(content: string): Generator<RegExpMatchArray> {
  for (const segment of splitMarkdownCodeRegions(content)) {
    if (!segment.code) {
      yield* segment.text.matchAll(LINK_PATTERN);
    }
  }
}

export interface PinnedLinkTarget {
  kind: "entity" | "note";
  id: string;
}

/**
 * Rewrites every name-only `[[Label]]` outside code that resolved on this save
 * into its id-pinned form, `[[Label|entity:<id>]]` — the form the editor's own
 * link picker inserts. Resolution is by name at save time but the NoteLink row
 * is by id, so a name-only link split in two the moment its target was
 * renamed: the backlink still pointed at it while the rendered body, matching
 * by the new name, showed the link as broken, and the next re-save dropped the
 * row. Pinning makes the body say what the row says. The label the author
 * wrote is kept as the link text. Unresolved labels are left alone, so a link
 * to something not created yet still resolves by name once it exists.
 */
export function pinResolvedNameLinks(
  content: string,
  resolveName: (label: string) => PinnedLinkTarget | null,
): string {
  return splitMarkdownCodeRegions(content)
    .map((segment) =>
      segment.code
        ? segment.text
        : segment.text.replace(
            LINK_PATTERN,
            (match, rawLabel: string, explicitTargetType?: string) => {
              if (explicitTargetType) {
                return match;
              }
              const label = rawLabel.trim();
              if (
                label.length === 0 ||
                label.length > MAX_WIKI_LINK_LABEL_LENGTH
              ) {
                return match;
              }
              const target = resolveName(label);
              return target
                ? `[[${rawLabel}|${target.kind}:${target.id}]]`
                : match;
            },
          ),
    )
    .join("");
}

/**
 * The inverse of pinResolvedNameLinks for the pins a note's audience may not
 * see: every `[[Label|kind:<id>]]` outside code for which `keep` says no is
 * rewritten to the name-only `[[Label]]`, so the id leaves the stored body.
 * A pin is the one place a record's id sits in text every reader receives, and
 * a note pinned while PRIVATE kept its pins when it was later widened — which
 * handed players `[[The Stranger|entity:<hidden NPC id>]]`.
 *
 * Applied to every explicit match, including one whose label the parser
 * skips (blank or over-long): such a link resolves to nothing, but its id is
 * still in the text.
 */
export function unpinLinks(
  content: string,
  keep: (target: PinnedLinkTarget) => boolean,
): string {
  return splitMarkdownCodeRegions(content)
    .map((segment) =>
      segment.code
        ? segment.text
        : segment.text.replace(
            LINK_PATTERN,
            (
              match,
              rawLabel: string,
              explicitTargetType?: string,
              rawExplicitTargetId?: string,
            ) => {
              if (!explicitTargetType) {
                return match;
              }
              const id = rawExplicitTargetId?.trim() ?? "";
              return id.length > 0 &&
                keep({ kind: explicitTargetType as "entity" | "note", id })
                ? match
                : `[[${rawLabel}]]`;
            },
          ),
    )
    .join("");
}

/** Whether `content` carries any explicit `[[Label|kind:<id>]]` pin. */
export function hasPinnedLinks(content: string): boolean {
  for (const match of proseMatches(content)) {
    if (match[2]) {
      return true;
    }
  }
  return false;
}
