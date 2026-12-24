import { API_ORIGIN, resolveUploadUrl } from "./apiOrigin";

// A rehype transform that runs AFTER rehype-sanitize in NoteContent, so it only
// ever sees what the sanitizer let through. It narrows that further; it never
// widens it — nothing here adds an attribute the sanitizer would have dropped
// except `target`/`rel` on links, which can only make a link safer.
//
// Minimal hast shapes rather than @types/hast: apps/web doesn't depend on it
// directly, and this only reads tagName/properties/children.
interface HastNode {
  type: string;
  tagName?: string;
  properties?: Record<string, unknown>;
  children?: HastNode[];
}

// rehype-sanitize prefixes every id/name with this to stop a note body from
// clobbering globals (window.<id>). In-page links are rewritten to match, so
// the prefix stays and heading/footnote links still land.
export const SANITIZE_CLOBBER_PREFIX = "user-content-";

const WIKI_LINK_PREFIX = "#sf-link:";
const ALLOWED_IMAGE_PREFIXES = ["/uploads/", "/shared-images/"];

// What a browser does to an href before reading it: leading/trailing C0
// controls and spaces are trimmed, and tabs/newlines anywhere are deleted.
// Checking the raw string instead would let `/\t/evil.example` past a "//"
// test and still be read as protocol-relative.
function browserNormalizedHref(href: string): string {
  return (
    href
      .replace(/[\t\n\r]/g, "")
      // eslint-disable-next-line no-control-regex -- matching C0 controls is the point
      .replace(/^[\u0000-\u0020]+|[\u0000-\u0020]+$/g, "")
  );
}

// `//host`, `/\host`, `\\host` and `\/host` all name ANOTHER host while
// looking like a path — browsers read a backslash as a slash in http(s) URLs.
// A note author has no reason to write one, so it renders as plain text.
function isProtocolRelative(href: string): boolean {
  return /^[/\\]{2}/.test(href);
}

function hasScheme(href: string): boolean {
  return /^[a-z][a-z0-9+.-]*:/i.test(href);
}

export type NoteLinkDisposition =
  | { kind: "in-page" }
  | { kind: "reject" }
  | { kind: "new-tab"; href: string }
  | { kind: "other-scheme" };

// Every non-`#` link in a note leaves the campaign desktop in a new tab —
// including a same-origin path like `/dashboard`: navigating the app tab in
// place would throw away the whole desktop (open windows, unsaved drafts), and
// a note is the last place a reader expects a link to do that.
export function classifyNoteLinkHref(rawHref: string): NoteLinkDisposition {
  const href = browserNormalizedHref(rawHref);
  if (href.startsWith("#")) {
    return { kind: "in-page" };
  }
  if (href === "" || isProtocolRelative(href)) {
    return { kind: "reject" };
  }
  let resolved: URL;
  try {
    resolved = new URL(href, window.location.origin);
  } catch {
    return { kind: "reject" };
  }
  if (resolved.protocol !== "http:" && resolved.protocol !== "https:") {
    // mailto:/irc:/xmpp: — the only other schemes the sanitizer keeps. They
    // hand off to another program rather than navigating the tab.
    return hasScheme(href) ? { kind: "other-scheme" } : { kind: "reject" };
  }
  if (!hasScheme(href) && resolved.origin !== window.location.origin) {
    // A scheme-less href that still resolved off-origin is a
    // protocol-relative spelling the prefix check did not anticipate.
    return { kind: "reject" };
  }
  // An absolute URL is kept as the author wrote it; a path is pinned to the
  // origin it resolved against, so the new tab lands where the check looked.
  return { kind: "new-tab", href: hasScheme(href) ? href : resolved.href };
}

const SAFE_LINK_REL = ["noopener", "noreferrer", "nofollow"];

// A rejected link keeps its text and loses everything that made it a link.
function demoteToText(node: HastNode): void {
  node.tagName = "span";
  node.properties = {};
}

// Only upload paths, after the same normalization the browser applies — so
// `/uploads/../graphql?…` (or `%2e%2e`, which URL parsing also folds) cannot
// aim an <img> request at an arbitrary API route.
export function safeNoteImagePath(rawSrc: string): string | null {
  const src = browserNormalizedHref(rawSrc);
  if (!src.startsWith("/") || isProtocolRelative(src) || src.includes("\\")) {
    return null;
  }
  let resolved: URL;
  try {
    resolved = new URL(src, API_ORIGIN);
  } catch {
    return null;
  }
  if (resolved.origin !== API_ORIGIN) {
    return null;
  }
  const path = resolved.pathname;
  if (!ALLOWED_IMAGE_PREFIXES.some((prefix) => path.startsWith(prefix))) {
    return null;
  }
  for (const segment of path.split("/")) {
    let decoded: string;
    try {
      decoded = decodeURIComponent(segment);
    } catch {
      return null;
    }
    if (
      decoded === "." ||
      decoded === ".." ||
      decoded.includes("/") ||
      decoded.includes("\\")
    ) {
      return null;
    }
  }
  return `${path}${resolved.search}`;
}

function transformElement(node: HastNode): boolean {
  const properties = node.properties ?? {};

  if (node.tagName === "a") {
    const href = typeof properties.href === "string" ? properties.href : "";
    if (href !== "") {
      const disposition = classifyNoteLinkHref(href);
      if (disposition.kind === "reject") {
        demoteToText(node);
        return true;
      }
      if (disposition.kind === "new-tab") {
        // Leaves the campaign desktop in a new tab rather than navigating the
        // whole app away, and hands the destination nothing — not even the
        // app's origin through the referrer.
        properties.href = disposition.href;
        properties.target = "_blank";
        properties.rel = SAFE_LINK_REL;
      } else if (disposition.kind === "other-scheme") {
        properties.rel = SAFE_LINK_REL;
      } else if (
        href.length > 1 &&
        href.startsWith("#") &&
        !href.startsWith(WIKI_LINK_PREFIX)
      ) {
        // The sanitizer prefixed the target's id once — including footnote ids
        // remark-gfm had already prefixed — so every in-page link gets exactly
        // one more prefix to match.
        properties.href = `#${SANITIZE_CLOBBER_PREFIX}${href.slice(1)}`;
      }
    }
    node.properties = properties;
    // The heading auto-link's octicon is stripped by the sanitizer, leaving
    // an empty, still-focusable anchor in front of every heading.
    const hasContent = (node.children ?? []).some(
      (child) =>
        child.type !== "text" ||
        ((child as unknown as { value?: string }).value ?? "").trim() !== "",
    );
    return hasContent;
  }

  if (node.tagName === "img") {
    const src = typeof properties.src === "string" ? properties.src : "";
    // Only images this deployment serves: a third-party image in a shared
    // note told whoever hosts it who read the note and when.
    const path = safeNoteImagePath(src);
    if (!path) {
      return false;
    }
    const resolved = resolveUploadUrl(path);
    if (!resolved) {
      return false;
    }
    properties.src = resolved;
    node.properties = properties;
  }

  return true;
}

function walk(node: HastNode): void {
  if (!node.children) {
    return;
  }
  node.children = node.children.filter((child) => {
    if (child.type === "element") {
      if (!transformElement(child)) {
        return false;
      }
    }
    walk(child);
    return true;
  });
}

export function rehypeNoteLinks() {
  return (tree: HastNode) => {
    walk(tree);
  };
}
