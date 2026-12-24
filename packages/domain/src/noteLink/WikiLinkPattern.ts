/**
 * The one definition of the `[[wiki link]]` syntax, shared by the server's
 * parser (apps/api NoteLinkParser, which decides what becomes a NoteLink row
 * on save) and the web viewer (apps/web lib/noteLinks.ts, which decides what
 * renders as a link).
 *
 * It lives here rather than being written twice because the two copies are
 * only *useful* while they agree, and a comment saying "keep these in step"
 * is not a mechanism: the client's copy kept an unbounded pattern for months
 * after the server's was hardened, so the ReDoS the server fixed was still
 * reachable — with the note stored, it fired in every reader's browser rather
 * than once on the writer's request. Sharing the module makes agreement a
 * property of the dependency graph instead of of reviewer memory.
 */

/** Labels longer than this are ignored (no real entity/note title is this long). */
export const MAX_WIKI_LINK_LABEL_LENGTH = 200;

/** Explicit target ids are short (cuids); anything longer isn't a real id. */
export const MAX_WIKI_LINK_TARGET_ID_LENGTH = 200;

/** Bounds the optional whitespace a legit link may carry around `|` and `:`. */
export const MAX_WIKI_LINK_INLINE_SPACES = 8;

/**
 * Builds the linear-time link pattern, matching
 * `[[Label]]` / `[[Label|entity:<id>]]` / `[[Label|note:<id>]]`.
 *
 * Every unbounded-scan piece is length-bounded so a match attempt at any
 * position fails after O(1) work: the label and id classes use `{1,N}` (not
 * `+`), and the inter-token whitespace uses `\s{0,N}` (not `\s*`). Without
 * these bounds the pattern is quadratic — `[[` can start at every position and
 * an unbounded lazy class scans to end looking for a `]]` that never comes, so
 * a single Player-supplied 100k-char note (e.g. `"[[a|entity:" + "[".repeat(n)`)
 * froze the event loop for ~8s server-side and ~29s in a reader's browser.
 * (An earlier revision had additionally made it *exponential* by wrapping the
 * label in overlapping greedy `\s*`; that's gone too — surrounding whitespace
 * is captured and trimmed by the caller instead.) Built with `RegExp` so the
 * bounds stay in lockstep with the constants they mirror.
 *
 * A factory rather than a shared constant: the pattern is global (`g`), so a
 * single instance would carry `lastIndex` between unrelated callers. Each call
 * site gets its own.
 */
export function createWikiLinkPattern(): RegExp {
  return new RegExp(
    `\\[\\[([^\\]|]{1,${MAX_WIKI_LINK_LABEL_LENGTH}}?)` +
      `(?:\\|\\s{0,${MAX_WIKI_LINK_INLINE_SPACES}}(entity|note)\\s{0,${MAX_WIKI_LINK_INLINE_SPACES}}` +
      `:\\s{0,${MAX_WIKI_LINK_INLINE_SPACES}}([^\\]]{1,${MAX_WIKI_LINK_TARGET_ID_LENGTH}}?))?\\]\\]`,
    "g",
  );
}
