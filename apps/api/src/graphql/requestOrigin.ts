import type { IncomingMessage } from "node:http";

/**
 * Whether a request to /graphql was sent by a browser on behalf of a page
 * that isn't this app, so it must not be allowed to act with the browser's
 * cookie.
 *
 * SameSite=Strict on the auth cookie is not that barrier. Strict and Lax
 * share one definition of "site" — the registrable domain — so a page on a
 * sibling subdomain (an unrelated app, a takeover-able CNAME, an XSS
 * elsewhere under the same domain) is same-site and its requests carry the
 * cookie. And /graphql accepts multipart/form-data, a CORS-simple content
 * type, so an auto-submitting form there needs no preflight for CORS to
 * refuse. The browser does, though, say where a request came from, in a way
 * a page cannot forge: `Origin` on every POST, and `Sec-Fetch-Site` on every
 * request from a browser new enough to send it.
 *
 * - An `Origin` that isn't WEB_ORIGIN is cross-origin, whatever else is sent.
 * - With no `Origin`, a `Sec-Fetch-Site` other than `same-origin` or `none`
 *   (the user typed the URL) is a browser request from somewhere else.
 * - Neither header at all is not a browser — curl, a server-side client, a
 *   healthcheck — and is left alone: nothing about that request is ambient.
 *
 * A request carrying a Bearer token is exempt. Its credential was put there
 * by the caller deliberately, not attached by the browser, so it is not the
 * thing a cross-site request forgery rides on.
 */
export function isForeignBrowserRequest(
  headers: IncomingMessage["headers"],
  webOrigin: string,
): boolean {
  const authorization = headers.authorization;

  if (
    typeof authorization === "string" &&
    authorization.startsWith("Bearer ")
  ) {
    return false;
  }

  const origin = headers.origin;

  if (typeof origin === "string" && origin !== "") {
    return origin !== webOrigin;
  }

  const fetchSite = headers["sec-fetch-site"];

  if (typeof fetchSite === "string" && fetchSite !== "") {
    return fetchSite !== "same-origin" && fetchSite !== "none";
  }

  return false;
}
