/**
 * The excerpt shown under a search result, split into plain and matched runs.
 *
 * Structured rather than a string of HTML on purpose. `ts_headline` wants to
 * wrap matches in `StartSel`/`StopSel` markers, and the obvious choice is
 * `<mark>`/`</mark>` — which then has to reach a React tree through
 * `dangerouslySetInnerHTML`, with the matched text being campaign prose a
 * player wrote. That is an XSS sink one careless `ts_headline` option away
 * from being live, in exchange for saving this type. So the markers are
 * control characters instead, and the split happens here, once, on the way
 * out of the repository.
 */
export interface SearchSnippetSegment {
  text: string;
  matched: boolean;
}

/**
 * The `StartSel`/`StopSel` handed to `ts_headline` — STX and ETX.
 *
 * Written as `String.fromCharCode` rather than as literal characters or unicode
 * escapes because these two travel a long way: into a SQL string
 * in the repository, out through `ts_headline`, back through the parser
 * below. Every hop is easier to read, grep and diff when the source says
 * which code point it means instead of carrying an invisible byte.
 *
 * Control characters and not `<mark>` or `**`: nothing a keyboard produces
 * and nothing that survives a copy-paste, so prose containing the delimiter
 * is not a case that arises. Text that did contain them anyway (a pasted
 * binary blob) would render one spurious highlight in its own snippet, and
 * that is the whole blast radius — these never become markup, and the
 * segments below are rendered as text either way.
 */
export const SNIPPET_MATCH_START = String.fromCharCode(2);
export const SNIPPET_MATCH_END = String.fromCharCode(3);

/**
 * Splits `ts_headline` output on the markers above. Empty runs are dropped,
 * so a snippet that begins with a match has no leading empty segment for the
 * client to filter.
 */
export function parseSearchSnippet(marked: string): SearchSnippetSegment[] {
  const segments: SearchSnippetSegment[] = [];
  let index = 0;

  while (index < marked.length) {
    const start = marked.indexOf(SNIPPET_MATCH_START, index);

    if (start === -1) {
      push(segments, marked.slice(index), false);
      break;
    }

    push(segments, marked.slice(index, start), false);

    const end = marked.indexOf(SNIPPET_MATCH_END, start + 1);

    if (end === -1) {
      // An unterminated marker means the headline was truncated mid-match.
      // The tail is still the excerpt the reader wants; only the highlight is
      // lost, so it is emitted as plain text rather than dropped.
      push(segments, marked.slice(start + 1), false);
      break;
    }

    push(segments, marked.slice(start + 1, end), true);
    index = end + 1;
  }

  return segments;
}

function push(
  segments: SearchSnippetSegment[],
  text: string,
  matched: boolean,
): void {
  if (text.length > 0) {
    segments.push({ text, matched });
  }
}

/** The snippet as plain text — what a screen reader and a title attribute want. */
export function searchSnippetText(segments: SearchSnippetSegment[]): string {
  return segments.map((segment) => segment.text).join("");
}
