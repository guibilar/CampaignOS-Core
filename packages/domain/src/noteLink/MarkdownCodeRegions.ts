/**
 * Splits markdown into code and non-code runs, so that both ends of the wiki
 * link pipeline agree on what is a link: the server's parser (which decides
 * what becomes a NoteLink row, and so a backlink) and the web viewer (which
 * decides what renders as one). Inside code a `[[Label]]` is text the reader
 * sees verbatim, not a link — and a backlink to text nobody can click was the
 * one place the two disagreed.
 *
 * Shared from here for the same reason WikiLinkPattern is: two copies only
 * stay useful while they agree.
 */
export interface MarkdownSegment {
  text: string;
  code: boolean;
}

const BLANK_LINE = /\n[ \t]*\n/g;
const LIST_MARKER = /^(?:([-*+])|(\d{1,9})[.)])(?= |$)/;
const FENCE = /^(`{3,}|~{3,})(.*)$/;
const FENCE_CLOSE = /^(`{3,}|~{3,}) *$/;
const ATX_HEADING = /^#{1,6}(?: |$)/;
const SETEXT_UNDERLINE = /^(?:=+|-+) *$/;
const THEMATIC_BREAK = /^(?:(?:\* *){3,}|(?:- *){3,}|(?:_ *){3,})$/;

/**
 * Expands tabs to 4-column stops. CommonMark's block structure treats a tab
 * as the spaces it would expand to, so classifying the expanded line makes
 * every index a column. Only classification sees this copy; the segments
 * always carry the original text.
 */
function expandTabs(line: string): string {
  if (!line.includes("\t")) {
    return line;
  }
  let out = "";
  for (const char of line) {
    out += char === "\t" ? " ".repeat(4 - (out.length % 4)) : char;
  }
  return out;
}

function indentAt(line: string, from: number): number {
  let index = from;
  while (line[index] === " ") {
    index += 1;
  }
  return index;
}

type Container =
  | { kind: "quote" }
  // `column`: where the item's content starts. `empty`: it has had no
  // content yet, so a blank line ends it.
  | { kind: "item"; column: number; empty: boolean };

interface FenceState {
  char: string;
  length: number;
  // How many containers the fence sits in, and the column its content is
  // relative to.
  depth: number;
  column: number;
}

/**
 * Matches a line against the open containers (CommonMark's first phase):
 * a quote continues on a `>` indented at most 3, a list item on a blank line
 * or one indented to its content column. Returns how many matched and where
 * the line's remainder starts.
 */
function matchContainers(
  line: string,
  containers: Container[],
): { matched: number; position: number } {
  let position = 0;
  let matched = 0;
  for (const container of containers) {
    const indent = indentAt(line, position);
    if (container.kind === "quote") {
      if (indent - position > 3 || line[indent] !== ">") {
        break;
      }
      position = line[indent + 1] === " " ? indent + 2 : indent + 1;
    } else if (indent >= line.length) {
      if (container.empty) {
        break;
      }
      position = line.length;
    } else if (indent >= container.column) {
      position = container.column;
    } else {
      break;
    }
    matched += 1;
  }
  return { matched, position };
}

/**
 * Tracks just enough of CommonMark's block structure to find code — the open
 * blockquotes and list items, an open fence, and whether a paragraph is open
 * (which is what makes an over-indented line a paragraph continuation rather
 * than indented code, and what lets a lazy line stay inside its containers).
 */
class BlockTracker {
  private containers: Container[] = [];
  private paragraphOpen = false;
  private fence: FenceState | null = null;
  // Whether the previous line was indented code (see the list-item rule).
  private afterIndentedCode = false;

  /**
   * Classifies one line: `code` for fence or indented code, and `starts`
   * when it begins a new block rather than continuing a paragraph (an inline
   * code span never crosses one).
   */
  classify(rawLine: string): { code: boolean; starts: boolean } {
    const result = this.classifyLine(rawLine);
    this.afterIndentedCode = result.indented === true;
    return { code: result.code, starts: result.starts };
  }

  private classifyLine(rawLine: string): {
    code: boolean;
    starts: boolean;
    indented?: boolean;
  } {
    const line = expandTabs(rawLine.replace(/\r?\n$/, ""));
    const { matched, position } = matchContainers(line, this.containers);

    if (this.fence) {
      const fence = this.fence;
      // Fenced code takes no lazy continuation: a line that leaves a
      // container ends the block before it.
      if (matched >= fence.depth) {
        const indent = indentAt(line, position);
        const close = FENCE_CLOSE.exec(line.slice(indent));
        if (
          indent - fence.column < 4 &&
          close &&
          close[1][0] === fence.char &&
          close[1].length >= fence.length
        ) {
          this.fence = null;
        }
        return { code: true, starts: false };
      }
      this.fence = null;
      this.paragraphOpen = false;
    }

    let cursor = position;
    const opened: Container[] = [];
    // A setext underline (`---`, `===`, or a lone `- `) closes the paragraph
    // it sits under as a heading — it never continues lazily and, under an
    // open paragraph, wins over a list item or a thematic break.
    if (
      this.paragraphOpen &&
      matched === this.containers.length &&
      indentAt(line, cursor) - cursor < 4 &&
      SETEXT_UNDERLINE.test(line.slice(indentAt(line, cursor)))
    ) {
      this.paragraphOpen = false;
      return { code: false, starts: false };
    }
    // Phase two: open new containers.
    for (;;) {
      const indent = indentAt(line, cursor);
      if (indent - cursor >= 4) {
        break;
      }
      if (line[indent] === ">") {
        opened.push({ kind: "quote" });
        cursor = line[indent + 1] === " " ? indent + 2 : indent + 1;
        continue;
      }
      const rest = line.slice(indent);
      if (THEMATIC_BREAK.test(rest)) {
        break;
      }
      const marker = LIST_MARKER.exec(rest);
      if (!marker) {
        break;
      }
      const markerEnd = indent + marker[0].length;
      const contentStart = indentAt(line, markerEnd);
      const empty = contentStart >= line.length;
      // A list item may interrupt a paragraph only when it has content and,
      // if ordered, starts at 1. micromark (what the viewer renders with)
      // applies the same rule directly under indented code, even across a
      // newly opened quote.
      const interrupting =
        (this.paragraphOpen &&
          opened.length === 0 &&
          matched === this.containers.length) ||
        (this.afterIndentedCode &&
          opened.every((container) => container.kind === "quote"));
      if (
        interrupting &&
        (empty || (marker[2] !== undefined && marker[2] !== "1"))
      ) {
        break;
      }
      const width = contentStart - markerEnd;
      const column = empty || width > 4 ? markerEnd + 1 : contentStart;
      opened.push({ kind: "item", column, empty });
      cursor = Math.min(column, line.length);
      if (empty) {
        break;
      }
    }

    const indent = indentAt(line, cursor);
    const blank = indent >= line.length;
    const rest = line.slice(indent);
    const fence = indent - cursor < 4 ? FENCE.exec(rest) : null;
    // A backtick fence's info string cannot hold a backtick: "```a``` b" is
    // an inline code span, not a fence.
    const opensFence =
      fence !== null && !(fence[1][0] === "`" && fence[2].includes("`"));
    const startsBlock =
      opensFence ||
      (indent - cursor < 4 &&
        (ATX_HEADING.test(rest) || THEMATIC_BREAK.test(rest)));

    // A lazy continuation: unmatched containers stay open when the line only
    // continues the paragraph they hold.
    if (
      opened.length === 0 &&
      matched < this.containers.length &&
      this.paragraphOpen &&
      !blank &&
      !startsBlock
    ) {
      return { code: false, starts: false };
    }

    this.containers = this.containers.slice(0, matched).concat(opened);
    if (opened.length > 0 || matched < this.containers.length) {
      this.paragraphOpen = false;
    }
    for (const container of this.containers) {
      if (container.kind === "item" && !blank) {
        container.empty = false;
      }
    }

    if (blank) {
      this.paragraphOpen = false;
      return { code: false, starts: true };
    }
    if (opensFence) {
      this.paragraphOpen = false;
      this.fence = {
        char: fence[1][0],
        length: fence[1].length,
        depth: this.containers.length,
        column: cursor,
      };
      return { code: true, starts: true };
    }
    if (indent - cursor >= 4 && !this.paragraphOpen) {
      return { code: true, starts: true, indented: true };
    }
    if (startsBlock) {
      this.paragraphOpen = false;
      return { code: false, starts: true };
    }
    const continues = this.paragraphOpen;
    this.paragraphOpen = true;
    return { code: false, starts: !continues };
  }
}

/**
 * Splits markdown into code and non-code runs: fenced blocks (``` / ~~~ at a
 * line start, indented 0-3 columns within their container — including inside
 * blockquotes and list items — closed by a fence of the same character at
 * least as long, by the end of the container it opened in, or running to the
 * end), indented code (4+ columns past its container, not continuing a
 * paragraph), and inline code spans (a backtick run closed by a run of
 * exactly the same length, never across a blank line — CommonMark's rules).
 * Tabs count as 4-column stops. Only the non-code runs get wiki-link
 * rewriting: inside code the generated `[Label](#sf-link:…)` is not a link, it
 * is text the reader sees verbatim. Linear in the content length. An
 * approximation of CommonMark's block phase (no HTML blocks, no link
 * reference definitions), checked against mdast-util-from-markdown — what the
 * viewer renders with — by apps/web's markdownCodeRegions.compare test.
 */
export function splitMarkdownCodeRegions(content: string): MarkdownSegment[] {
  // Prose is grouped per block, so an inline code span is only ever looked
  // for inside the paragraph it would have to close in.
  const segments: MarkdownSegment[] = [];
  const tracker = new BlockTracker();
  for (const line of content.split(/(?<=\n)/)) {
    if (!line) {
      continue;
    }
    const { code, starts } = tracker.classify(line);
    const last = segments[segments.length - 1];
    if (last && last.code === code && (code || !starts)) {
      last.text += line;
    } else {
      segments.push({ text: line, code });
    }
  }

  return segments.flatMap((segment) =>
    segment.code ? [segment] : splitInlineCode(segment.text),
  );
}

function splitInlineCode(text: string): MarkdownSegment[] {
  const segments: MarkdownSegment[] = [];
  // Blank-line positions, found once: re-scanning for the next one from every
  // backtick run made a note full of `a`a`a… quadratic.
  const blankLines: number[] = [];
  BLANK_LINE.lastIndex = 0;
  for (
    let found = BLANK_LINE.exec(text);
    found;
    found = BLANK_LINE.exec(text)
  ) {
    blankLines.push(found.index);
  }
  let nextBlank = 0;
  let cursor = 0;
  let proseStart = 0;
  while (cursor < text.length) {
    if (text[cursor] !== "`") {
      cursor += 1;
      continue;
    }
    let runEnd = cursor;
    while (text[runEnd] === "`") {
      runEnd += 1;
    }
    const runLength = runEnd - cursor;
    // The paragraph this span must close inside.
    while (nextBlank < blankLines.length && blankLines[nextBlank] < runEnd) {
      nextBlank += 1;
    }
    const limit =
      nextBlank < blankLines.length ? blankLines[nextBlank] : text.length;

    let search = runEnd;
    let closeAt = -1;
    while (search < limit) {
      const next = text.indexOf("`", search);
      if (next === -1 || next >= limit) {
        break;
      }
      let end = next;
      while (text[end] === "`") {
        end += 1;
      }
      if (end - next === runLength) {
        closeAt = end;
        break;
      }
      search = end;
    }

    if (closeAt === -1) {
      // An unmatched run is literal backticks, not code.
      cursor = runEnd;
      continue;
    }
    if (cursor > proseStart) {
      segments.push({ text: text.slice(proseStart, cursor), code: false });
    }
    segments.push({ text: text.slice(cursor, closeAt), code: true });
    cursor = closeAt;
    proseStart = closeAt;
  }
  if (proseStart < text.length) {
    segments.push({ text: text.slice(proseStart), code: false });
  }
  return segments;
}
