// Guards against an open-redirect via `?next=https://evil.com` — only an
// in-app path is ever honored as a post-login/register redirect.
//
// A prefix check is not enough. `//evil.com` (protocol-relative) and
// `/\evil.com` (browsers normalize `\` to `/`) start with `/` yet navigate
// off-site, and the URL parser also strips ASCII tab, LF and CR anywhere in
// the input, so `/\t/evil.com` passes any `startsWith("//")` test and still
// resolves to `//evil.com`. So the value is resolved exactly the way the
// browser will resolve it and judged by the origin that comes out, and the
// navigation then uses only that resolved path — never the raw string.
function hasUnsafeCharacter(value: string): boolean {
  for (let i = 0; i < value.length; i += 1) {
    const code = value.charCodeAt(i);
    // C0 controls (tab, LF, CR among them), DEL, and the backslash browsers
    // treat as "/".
    if (code < 0x20 || code === 0x7f || code === 0x5c) {
      return true;
    }
  }
  return false;
}

export function safeNextPath(
  value: string | null,
  origin: string = window.location.origin,
): string | null {
  if (!value || !value.startsWith("/") || hasUnsafeCharacter(value)) {
    return null;
  }

  let url: URL;
  try {
    url = new URL(value, origin);
  } catch {
    return null;
  }

  if (url.origin !== origin) {
    return null;
  }

  return `${url.pathname}${url.search}${url.hash}`;
}
