import { mapExchange, type CombinedError, type Operation } from "urql";

import { resetAndNavigate } from "./logout";

/**
 * Sends the reader to sign in again when their session ends under them.
 *
 * `RequireAuth` checks the session once, when the protected area mounts, and
 * moving between the dashboard, a campaign, the account page and the consent
 * screen never re-checks. So a session that ends mid-visit — the 8-hour JWT
 * expiry, a ban, a password change or a log-out on another device — used to
 * surface as whatever each page made of its first failed query: "Campaign not
 * found.", a bare "Not authenticated" banner, "Signed in as —", with no way
 * back but typing /login.
 *
 * Queries and subscriptions count; mutations do not. A mutation answers
 * UNAUTHENTICATED for reasons that have nothing to do with the session — a
 * wrong current password on the password change, a wrong password on sign-in —
 * and treating those as a lost session would sign people out for a typo. A
 * query only says it when there is no signed-in user at all, and so does a
 * subscription: it is what the desktop's live channels answer after the server
 * closed their socket on a revoked session (4403) and the reconnect came back
 * with no session — the one moment nothing else on an idle desktop would
 * notice.
 */

// Pages a signed-out visitor is meant to see. A query failing there is the
// page working as designed, and redirecting would loop on /login itself.
const PUBLIC_PATH_PREFIXES = [
  "/login",
  "/register",
  "/invites",
  "/forgot-password",
  "/reset-password",
  "/confirm-email",
];

export function isPublicPath(pathname: string): boolean {
  if (pathname === "/") {
    // The index route reads `me` to decide where to send the visitor.
    return true;
  }
  return PUBLIC_PATH_PREFIXES.some(
    (prefix) => pathname === prefix || pathname.startsWith(`${prefix}/`),
  );
}

export function isSessionExpiredError(
  error: CombinedError,
  operation: Operation,
): boolean {
  if (operation.kind !== "query" && operation.kind !== "subscription") {
    return false;
  }
  return error.graphQLErrors.some(
    (graphQLError) => graphQLError.extensions?.code === "UNAUTHENTICATED",
  );
}

let redirecting = false;

/**
 * The decision, separate from the exchange so it can be tested without a
 * client: redirect once, for a query, away from a protected page.
 */
export function handleSessionExpiry(
  error: CombinedError,
  operation: Operation,
  location: Pick<Location, "pathname" | "search">,
  navigate: (destination: string) => void,
): boolean {
  if (redirecting || !isSessionExpiredError(error, operation)) {
    return false;
  }
  return redirectToSignIn(location, navigate);
}

/**
 * Sends the reader to sign in, coming back here afterwards — once per page
 * load, and never from a page a signed-out visitor is meant to see. Also used
 * after a revoked-session socket close, once `me` confirms the session is gone
 * (see urqlClient).
 */
export function redirectToSignIn(
  location: Pick<Location, "pathname" | "search">,
  navigate: (destination: string) => void,
): boolean {
  if (redirecting || isPublicPath(location.pathname)) {
    return false;
  }
  // One redirect per page load: every query on the page fails the same way,
  // and the first navigation is already on its way out.
  redirecting = true;
  navigate(
    `/login?next=${encodeURIComponent(`${location.pathname}${location.search}`)}`,
  );
  return true;
}

export function sessionExpiryExchange(
  navigate: (destination: string) => void = resetAndNavigate,
) {
  return mapExchange({
    onError(error, operation) {
      handleSessionExpiry(error, operation, window.location, navigate);
    },
  });
}

/** Test hook: lets each test start from a page that hasn't redirected yet. */
export function resetSessionExpiryForTests(): void {
  redirecting = false;
}
