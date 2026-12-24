import {
  createWikiLinkPattern,
  MAX_WIKI_LINK_LABEL_LENGTH,
  splitMarkdownCodeRegions,
} from "@campaignos/domain";

export interface WikiLinkEntity {
  id: string;
  name: string;
}

export interface WikiLinkNote {
  id: string;
  title: string;
}

export interface WikiLinkTargets {
  entities: WikiLinkEntity[];
  notes: WikiLinkNote[];
}

export type WikiLinkHref =
  | { kind: "entity"; id: string }
  | { kind: "note"; id: string }
  | { kind: "unresolved" };

// The same pattern object the server's parser (apps/api/.../NoteLinkParser.ts)
// builds, imported rather than re-typed: what the viewer turns into a link is
// exactly what the API turned into a NoteLink row on save, and the two cannot
// drift apart because there is only one of them.
//
// This module previously carried its own copy, and it kept the unbounded
// `[^\]|]+?` / `\s*` form after the server's was bounded — 100k `[` characters
// (exactly Note's MAX_CONTENT_LENGTH) took ~29s here versus ~63ms there. Since
// this runs on read, in every reader's browser, one stored note froze the note
// view for the whole campaign. See WikiLinkPattern.ts for the bounds.
const WIKI_LINK_PATTERN = createWikiLinkPattern();

const HREF_PREFIX = "#sf-link:";

// A fragment href rather than a custom protocol: markdown sanitizers drop
// unknown schemes, and every renderer leaves "#..." alone.
function hrefFor(target: WikiLinkHref): string {
  return target.kind === "unresolved"
    ? `${HREF_PREFIX}unresolved`
    : `${HREF_PREFIX}${target.kind}:${target.id}`;
}

export function isWikiLinkHref(href: string): boolean {
  return href.startsWith(HREF_PREFIX);
}

export function parseWikiLinkHref(href: string): WikiLinkHref | null {
  if (!href.startsWith(HREF_PREFIX)) {
    return null;
  }

  const rest = href.slice(HREF_PREFIX.length);
  if (rest === "unresolved") {
    return { kind: "unresolved" };
  }

  // A missing separator used to slice from -1, so `#sf-link:notes` read as
  // kind "note" with id "notes"; anyone can hand-write such a link.
  const separator = rest.indexOf(":");
  if (separator === -1) {
    return null;
  }
  const kind = rest.slice(0, separator);
  const id = rest.slice(separator + 1);
  if (!id) {
    return null;
  }

  return kind === "entity" || kind === "note" ? { kind, id } : null;
}

// Resolution order matches NoteLinkResolver: an explicit `|entity:<id>` /
// `|note:<id>` wins, then a same-named entity, then a note title. The
// candidate lists are the links the API already resolved and persisted for
// this note, so a link that renders as live here is one that really exists.
function resolveLink(
  label: string,
  explicitKind: string | undefined,
  explicitId: string | undefined,
  targets: WikiLinkTargets,
): WikiLinkHref {
  if (explicitKind === "entity" && explicitId) {
    const entity = targets.entities.find((item) => item.id === explicitId);
    return entity ? { kind: "entity", id: entity.id } : { kind: "unresolved" };
  }

  if (explicitKind === "note" && explicitId) {
    const note = targets.notes.find((item) => item.id === explicitId);
    return note ? { kind: "note", id: note.id } : { kind: "unresolved" };
  }

  const entity = targets.entities.find((item) => item.name === label);
  if (entity) {
    return { kind: "entity", id: entity.id };
  }

  // Exactly one, as NoteLinkResolver requires: an ambiguous title resolves to
  // nothing on the server, so taking the first match here made NoteFormWindow's
  // preview show a live link that the saved note would not have.
  const notes = targets.notes.filter((item) => item.title === label);
  return notes.length === 1
    ? { kind: "note", id: notes[0].id }
    : { kind: "unresolved" };
}

function escapeLinkText(label: string): string {
  return label.replace(/([\\[\]])/g, "\\$1");
}

/**
 * Rewrites `[[Label]]` references into ordinary markdown links pointing at
 * `#sf-link:` fragments, so the markdown renderer handles them like any
 * other link and the viewer only has to intercept clicks. Unresolvable
 * references still render (dimmed) rather than disappearing, which is how a
 * writer notices a typo'd or not-yet-created target.
 */
export function toMarkdownWithWikiLinks(
  content: string,
  targets: WikiLinkTargets,
): string {
  // Code is left exactly as written — and the server's parser skips it too,
  // so a `[[link]]` inside code makes no NoteLink row either.
  return splitMarkdownCodeRegions(content)
    .map((segment) =>
      segment.code ? segment.text : rewriteWikiLinks(segment.text, targets),
    )
    .join("");
}

function rewriteWikiLinks(content: string, targets: WikiLinkTargets): string {
  return content.replace(
    WIKI_LINK_PATTERN,
    (match, rawLabel: string, explicitKind?: string, explicitId?: string) => {
      // The shared pattern captures the label and id with their surrounding
      // whitespace (bounding it inside the pattern is what made it linear —
      // see WikiLinkPattern.ts), so the trimming parseNoteLinks does in code
      // has to happen here too or `[[ Downtown ]]` would look up " Downtown ".
      const label = rawLabel.trim();

      // Exactly the matches parseNoteLinks skips: an empty label (`[[   ]]`)
      // or one no real title could have. The server never made a NoteLink row
      // for these, so the viewer leaves the text as the author wrote it rather
      // than rendering a link that resolves to nothing.
      if (label.length === 0 || label.length > MAX_WIKI_LINK_LABEL_LENGTH) {
        return match;
      }

      const target = resolveLink(
        label,
        explicitKind,
        explicitId?.trim(),
        targets,
      );
      return `[${escapeLinkText(label)}](${hrefFor(target)})`;
    },
  );
}

/**
 * The note's text with every wiki link reduced to its label, for one-line
 * previews. Built on the same bounded pattern as the renderer: a preview used
 * to run its own unbounded regex, and one note holding `[[` followed by a few
 * thousand spaces froze every reader's browser on the entity's Notes tab.
 */
export function stripWikiLinks(content: string): string {
  return splitMarkdownCodeRegions(content)
    .map((segment) =>
      segment.code
        ? segment.text
        : segment.text.replace(WIKI_LINK_PATTERN, (match, rawLabel: string) => {
            const label = rawLabel.trim();
            return label.length === 0 ? match : label;
          }),
    )
    .join("");
}

// Previews are recomputed on every render (each keystroke in a filter box),
// and a note body runs to 100k characters, so the result is cached by content.
const PREVIEW_CACHE_LIMIT = 500;
const previewCache = new Map<string, string>();

/**
 * A two-line plain-text preview of a note body: links reduced to their labels,
 * whitespace collapsed, cut at 180 characters (the preview is clamped to two
 * lines in CSS, so one line's length left the second blank).
 */
export function notePreview(content: string): string {
  const cached = previewCache.get(content);
  if (cached !== undefined) {
    return cached;
  }

  const flat = stripWikiLinks(content).replace(/\s+/g, " ").trim();
  const preview = flat.length > 180 ? `${flat.slice(0, 180)}…` : flat;
  if (previewCache.size >= PREVIEW_CACHE_LIMIT) {
    previewCache.clear();
  }
  previewCache.set(content, preview);
  return preview;
}

/**
 * The text a link picker inserts at the cursor. Ids are pinned so the link
 * survives a later rename of the target.
 */
export function wikiLinkFor(
  kind: "entity" | "note",
  label: string,
  id: string,
): string {
  return `[[${wikiLinkLabel(label)}|${kind}:${id}]]`;
}

/**
 * A name made safe to sit in a link's label. The shared pattern accepts no
 * `]` or `|` in a label and nothing over MAX_WIKI_LINK_LABEL_LENGTH, while an
 * entity name or note title may contain either and run to 255 characters — so
 * inserting it raw produced a link the server never parsed (no NoteLink row,
 * no backlink). The id is pinned, so the label is display text only.
 */
function wikiLinkLabel(label: string): string {
  const safe = label
    .replace(/\[/g, "(")
    .replace(/\]/g, ")")
    .replace(/\|/g, "/")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, MAX_WIKI_LINK_LABEL_LENGTH)
    .trim();
  return safe.length > 0 ? safe : "link";
}
