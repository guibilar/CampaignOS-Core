import { useMemo, useRef } from "react";
import type { MouseEvent } from "react";
import MDEditor from "@uiw/react-md-editor";
import rehypeSanitize from "rehype-sanitize";

import {
  isWikiLinkHref,
  parseWikiLinkHref,
  toMarkdownWithWikiLinks,
} from "../lib/noteLinks";
import { rehypeNoteLinks } from "../lib/noteMarkdownPlugin";
import type { WikiLinkTargets } from "../lib/noteLinks";
import styles from "./NoteContent.module.css";

export interface NoteContentProps {
  content: string;
  // The links the API resolved for this note — what a `[[reference]]` is
  // matched against. See lib/noteLinks.ts.
  targets: WikiLinkTargets;
  // Omitted by the editor's own preview pane, where a [[link]] should look
  // like a link but not navigate anywhere mid-edit.
  onOpenEntity?: (entityId: string) => void;
  onOpenNote?: (noteId: string) => void;
}

// Read-only rendering of a note's markdown, with `[[wiki links]]` turned
// into in-app navigation instead of hrefs the browser would follow.
export function NoteContent({
  content,
  targets,
  onOpenEntity,
  onOpenNote,
}: NoteContentProps) {
  // Memoized because this is a full scan-and-rewrite of a note body that may
  // be up to Note.MAX_CONTENT_LENGTH (100k) characters, and this component
  // re-renders for reasons that have nothing to do with the text — a parent
  // window moving, a target list arriving. Without it that work was repeated
  // synchronously on every render, on the same thread as the desktop's drag
  // handling.
  const source = useMemo(
    () => toMarkdownWithWikiLinks(content, targets),
    [content, targets],
  );

  const containerRef = useRef<HTMLDivElement>(null);

  function handleClick(event: MouseEvent<HTMLDivElement>) {
    const anchor = (event.target as HTMLElement).closest("a");
    const href = anchor?.getAttribute("href");
    if (!href) {
      return;
    }

    if (href.startsWith("#") && !isWikiLinkHref(href)) {
      // A heading or footnote link. Resolved inside this note rather than
      // against the document: ids are not unique across open note windows,
      // and a hash change on the campaign desktop's URL helps nobody.
      event.preventDefault();
      let id: string;
      try {
        id = decodeURIComponent(href.slice(1));
      } catch {
        // A stray `%` in a hand-written fragment — match it as written.
        id = href.slice(1);
      }
      const targetElement = Array.from(
        containerRef.current?.querySelectorAll("[id]") ?? [],
      ).find((element) => element.id === id);
      targetElement?.scrollIntoView({ block: "start" });
      return;
    }

    const target = parseWikiLinkHref(href);
    if (!target) {
      if (isWikiLinkHref(href)) {
        // Shaped like a wiki link but naming nothing usable — hand-written
        // markdown can produce one. Never a page load.
        event.preventDefault();
        event.stopPropagation();
      }
      // Otherwise an ordinary link in the note body — let the browser have
      // it (every such link opens in a new tab, see noteMarkdownPlugin).
      return;
    }

    // Wiki links are navigation inside the desktop, never a page load, so
    // they never reach the browser even when unresolved. stopPropagation so a
    // preview rendered inside a clickable row opens the link's target, not the
    // row's own note.
    event.preventDefault();
    event.stopPropagation();

    if (target.kind === "entity") {
      onOpenEntity?.(target.id);
    } else if (target.kind === "note") {
      onOpenNote?.(target.id);
    }
  }

  return (
    // Click delegation rather than per-anchor handlers: the markdown
    // renderer owns the DOM. Keyboard users are covered because activating
    // a focused anchor with Enter fires a click event that lands here too —
    // which is also why the delegating div itself owes no key handler or
    // role: the anchors inside are the interactive elements.
    // eslint-disable-next-line jsx-a11y/click-events-have-key-events, jsx-a11y/no-static-element-interactions
    <div ref={containerRef} className={styles.content} onClick={handleClick}>
      {/*
        DANGER: the `rehypePlugins={[rehypeSanitize]}` below is the ONLY thing
        standing between a note body and stored XSS. Do not remove it, and do
        not add a plugin ahead of it.

        Raw HTML in a note body (e.g. <script>, <iframe>, <img onerror>) IS
        parsed into real hast element nodes before we see it. MDEditor.Markdown
        is @uiw/react-markdown-preview (react-md-editor's Editor.factory.js
        assigns `Editor.Markdown = MarkdownPreview`), and that component's
        esm/index.js hard-codes its rehype chain as

          [reservedMeta, rehypeRaw, retrieveMeta, ...defaults,
           rehypeRewrite, rehypeAttrs, ...props.rehypePlugins, rehypePrism]

        — rehype-raw is unconditional and sits *before* anything we pass. It is
        not gated on `skipHtml`, so there is no prop we can set to keep raw HTML
        out of the tree. What saves us is ordering: our rehype-sanitize runs
        after rehype-raw and strips the elements and attributes it produced. An
        earlier version of this comment claimed rehype-raw was absent because
        `skipHtml` defaults to true, and that sanitizing was therefore belt-and-
        braces; that was never true of this version, and acting on it (dropping
        the prop as redundant) turns `<img src=x onerror=...>` in any note body
        into stored XSS for every campaign member.

        Do not set `skipHtml={false}` either: esm/preview.js appends a *second*
        rehype-raw when it is false, and that one lands after our sanitizer —
        re-parsing the raw HTML back into the tree once sanitization has already
        run.

        rehype-sanitize is also the only URL filter in the pipeline:
        preview.js passes `urlTransform = url => url` to react-markdown, which
        replaces react-markdown's own `javascript:`/`data:` href defusing. The
        sanitizer's default (GitHub) schema drops those protocols, and keeps our
        `#sf-link:` wiki-link fragments — the `#` precedes the first `:`, so it
        isn't read as a protocol.

        rehypeNoteLinks comes AFTER the sanitizer (never before it): it only
        narrows what survived — off-site images dropped, uploads resolved
        against the API origin, external links opened in a new tab, in-page
        links matched to the sanitizer's id prefix, empty heading anchors
        removed. disableCopy keeps the code-copy button out: the sanitizer
        stripped its attributes and left an empty div in every code block.
      */}
      <MDEditor.Markdown
        source={source}
        rehypePlugins={[rehypeSanitize, rehypeNoteLinks]}
        disableCopy
      />
    </div>
  );
}
