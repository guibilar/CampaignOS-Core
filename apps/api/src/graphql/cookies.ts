import { isProductionMode } from "../config/runtimeMode";

export interface CookieOptions {
  maxAge?: number;
}

export const AUTH_COOKIE_NAME = "token";
/**
 * The name the session cookie carries wherever it is Secure (production).
 *
 * The `__Host-` prefix makes the browser refuse the cookie unless it is
 * Secure, Path=/ and has no Domain attribute — which is what stops a sibling
 * subdomain from planting one. A plain `token` can be set by any host under
 * the registrable domain with `Domain=.example.com; Path=/graphql`; browsers
 * send the longer-path cookie first, and parseCookie returns the first match,
 * so the victim's browser would quietly act as the attacker's account —
 * the session fixation credential.ts already refuses API tokens from cookies
 * to prevent. Browsers reject `__Host-` without Secure, which is why plain
 * `token` stays the name over plain-HTTP dev.
 */
export const SECURE_AUTH_COOKIE_NAME = "__Host-token";
export const AUTH_COOKIE_MAX_AGE = 8 * 60 * 60;

function isSecureCookieMode(): boolean {
  return isProductionMode();
}

/** The name setAuthCookie writes under in the current mode. */
export function authCookieName(): string {
  return isSecureCookieMode() ? SECURE_AUTH_COOKIE_NAME : AUTH_COOKIE_NAME;
}

/**
 * Reads the session cookie. In Secure mode only the `__Host-` name counts: a
 * plain `token` there is either a leftover from before the rename or one a
 * sibling host planted, and honouring it would reopen exactly the fixation
 * the prefix closes.
 */
export function readAuthCookie(cookieHeader: string | null): string | null {
  return parseCookie(cookieHeader, authCookieName());
}

/**
 * Set-Cookie values that sign this browser out: the current name, and in
 * Secure mode the pre-rename `token` too, so a cookie issued before the
 * rename does not linger.
 */
export function clearedAuthCookies(): string[] {
  const names = isSecureCookieMode()
    ? [SECURE_AUTH_COOKIE_NAME, AUTH_COOKIE_NAME]
    : [AUTH_COOKIE_NAME];

  return names.map((name) => serializeCookie(name, "", { maxAge: 0 }));
}

/**
 * Strict rather than Lax: it withholds the cookie on cross-site top-level
 * navigations too, where Lax deliberately makes an exception.
 *
 * It is not, on its own, the CSRF barrier, and an earlier version of this
 * comment was wrong to say it was. Strict and Lax use the same definition of
 * "same site" — the registrable domain — so a page on a sibling subdomain (an
 * unrelated app, a takeover-able CNAME) is same-site under both, and its
 * requests carry this cookie. Because /graphql accepts multipart/form-data
 * (the schema has `Upload` scalars) — a CORS-simple content type a form can
 * post with no preflight — such a page could drive authenticated mutations.
 * The barrier is the Origin / Sec-Fetch-Site check in graphql/requestOrigin.ts,
 * applied in server.ts before yoga runs.
 *
 * Nothing here needs Lax's navigation exception: every emailed link (invite,
 * reset, confirm) lands on the SPA, which then makes its own same-origin XHR
 * with `credentials: "include"` — the cookie is never required on the
 * navigation itself.
 */
export function serializeCookie(
  name: string,
  value: string,
  options: CookieOptions = {},
): string {
  const attrs = ["Path=/", "HttpOnly", "SameSite=Strict"];

  if (isSecureCookieMode()) {
    attrs.push("Secure");
  }

  if (options.maxAge !== undefined) {
    attrs.push(`Max-Age=${options.maxAge}`);
  }

  return `${name}=${value}; ${attrs.join("; ")}`;
}

export function parseCookie(
  cookieHeader: string | null,
  name: string,
): string | null {
  if (!cookieHeader) {
    return null;
  }

  for (const part of cookieHeader.split(";")) {
    const separatorIndex = part.indexOf("=");

    if (separatorIndex === -1) {
      continue;
    }

    const key = part.slice(0, separatorIndex).trim();

    if (key === name) {
      return part.slice(separatorIndex + 1).trim();
    }
  }

  return null;
}
