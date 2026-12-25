import { useEffect, useState } from "react";
import { useParams } from "react-router-dom";

/**
 * The single-use token an emailed link carries (password reset, invite,
 * registration, email confirmation).
 *
 * New links put it in the URL fragment — `/reset-password#<token>` — because
 * a fragment never leaves the browser: a path segment lands in every access
 * log between the reader and the API (nginx's, the TLS terminator's) and in
 * any analytics beacon that reports the page URL, and whoever can read those
 * can take over an account inside the link's lifetime. Links already sent
 * still carry it in the path, so the route param is read as a fallback — and
is then handled exactly like a fragment token.
 *
 * Read on mount, and again when a newer link is opened in the same tab: only
 * the fragment differs then, so the browser doesn't reload the page. Pages key
 * their content on the token, so a new link starts them afresh.
 *
 * The token is then dropped from the address bar so
 * it isn't copied, bookmarked or reported later, and kept in sessionStorage
 * (this tab only) so a reload — or the sign-in detour an invite needs —
 * still finds it — for a limited time, see LINK_TOKEN_TTL_MS. `clearLinkToken`
 * forgets it once the link has been used.
 */
export type LinkTokenKind = "reset" | "register" | "invite" | "confirmEmail";

function storageKey(kind: LinkTokenKind): string {
  return `campaignos:linkToken:${kind}`;
}

/**
 * sessionStorage keys the sign-in/sign-out reset (lib/logout.ts) must keep.
 *
 * An invite is the one link whose whole point is to survive an identity
 * change: a signed-out invitee is sent to sign in (or register) and back, and
 * a reader signed in as the wrong account signs out first — both of which go
 * through the full reset that sweeps every `campaignos:` key. The other kinds
 * are used on the page they land on, with no detour, so a reset drops them
 * like any other per-identity state.
 */
export const LINK_TOKEN_KEYS_KEPT_ACROSS_RESET: readonly string[] = [
  storageKey("invite"),
];

/**
 * How long a remembered token is honoured after it was read off the link.
 *
 * The stored copy exists only to bridge a reload or the sign-in detour; past
 * that it is a live credential sitting in a tab someone else may sit down at.
 * So it is stamped when stored and dropped once it is older than this:
 *
 * - invite: 2 hours — its detour may be a whole registration (and checking an
 *   inbox for the platform invite on the way), and it is the one token kept
 *   across the sign-in reset (lib/logout.ts);
 * - everything else: 30 minutes — reset, register and confirm-email tokens are
 *   used on the page they land on, so the stored copy only has to outlive a
 *   reload or a slow form.
 *
 * Either way the server's own expiry still applies; this only shortens how
 * long the browser keeps offering the token.
 */
export const LINK_TOKEN_TTL_MS: Readonly<Record<LinkTokenKind, number>> = {
  invite: 2 * 60 * 60 * 1000,
  reset: 30 * 60 * 1000,
  register: 30 * 60 * 1000,
  confirmEmail: 30 * 60 * 1000,
};

interface StoredLinkToken {
  token: string;
  storedAt: number;
}

function parseStored(raw: string): StoredLinkToken | null {
  try {
    const value: unknown = JSON.parse(raw);
    if (
      typeof value === "object" &&
      value !== null &&
      typeof (value as StoredLinkToken).token === "string" &&
      typeof (value as StoredLinkToken).storedAt === "number"
    ) {
      return value as StoredLinkToken;
    }
  } catch {
    // Not ours (or a pre-TTL bare string): treated as absent below.
  }
  return null;
}

function readStored(kind: LinkTokenKind): string | null {
  try {
    const raw = window.sessionStorage.getItem(storageKey(kind));
    if (raw === null) {
      return null;
    }
    const stored = parseStored(raw);
    const age = stored ? Date.now() - stored.storedAt : Number.NaN;
    // An unstamped value (stored before the TTL existed), an expired one, or
    // one stamped in the future (a clock moved back) is dropped, not trusted.
    if (!stored || !(age >= 0 && age <= LINK_TOKEN_TTL_MS[kind])) {
      window.sessionStorage.removeItem(storageKey(kind));
      return null;
    }
    return stored.token;
  } catch {
    return null;
  }
}

function store(kind: LinkTokenKind, token: string): void {
  try {
    const value: StoredLinkToken = { token, storedAt: Date.now() };
    window.sessionStorage.setItem(storageKey(kind), JSON.stringify(value));
  } catch {
    // Without storage the token still works for this page view.
  }
}

/**
 * `usedToken` is the one just redeemed: a newer link opened while that request
 * was in flight has stored its own by now, and that one must stay.
 */
export function clearLinkToken(kind: LinkTokenKind, usedToken?: string): void {
  try {
    if (usedToken !== undefined && readStored(kind) !== usedToken) {
      return;
    }
    window.sessionStorage.removeItem(storageKey(kind));
  } catch {
    // Nothing to clear.
  }
}

function readFragmentToken(): string | null {
  const fragment = window.location.hash.slice(1);
  if (!fragment) {
    return null;
  }
  try {
    return decodeURIComponent(fragment);
  } catch {
    return null;
  }
}

// Removes the trailing `/<token>` segment from the address bar. Only the last
// segment is compared, decoded, so an unexpected URL shape is left alone.
function stripPathToken(pathToken: string): void {
  const { pathname, search } = window.location;
  const slash = pathname.lastIndexOf("/");
  if (slash <= 0) {
    return;
  }
  let lastSegment: string;
  try {
    lastSegment = decodeURIComponent(pathname.slice(slash + 1));
  } catch {
    return;
  }
  if (lastSegment !== pathToken) {
    return;
  }
  window.history.replaceState(
    window.history.state,
    "",
    `${pathname.slice(0, slash)}${search}`,
  );
}

export function resolveLinkToken(
  kind: LinkTokenKind,
  pathToken: string | undefined,
): string | null {
  const fromFragment = readFragmentToken();

  if (fromFragment) {
    store(kind, fromFragment);
    window.history.replaceState(
      window.history.state,
      "",
      `${window.location.pathname}${window.location.search}`,
    );
    return fromFragment;
  }

  if (pathToken) {
    // An older link with the token in the path. Kept like a fragment token so
    // the sign-in detour (which deliberately carries no token in `next`) and a
    // reload still find it, and dropped from the address bar so the page
    // doesn't go on showing — and the history keep — a live credential.
    store(kind, pathToken);
    stripPathToken(pathToken);
    return pathToken;
  }

  return readStored(kind);
}

export function useLinkToken(kind: LinkTokenKind): string | null {
  const { token } = useParams<{ token?: string }>();
  const [resolved, setResolved] = useState(() => resolveLinkToken(kind, token));

  useEffect(() => {
    function handleHashChange() {
      // Only a link that carries a token: dropping the old one because the
      // fragment merely went away would break the page being used.
      if (readFragmentToken()) {
        setResolved(resolveLinkToken(kind, undefined));
      }
    }
    window.addEventListener("hashchange", handleHashChange);
    return () => window.removeEventListener("hashchange", handleHashChange);
  }, [kind]);

  return resolved;
}
