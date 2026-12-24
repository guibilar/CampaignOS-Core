import { isApiTokenValue } from "../modules/apiToken/application/ApiTokenService";

export type CredentialSource = "header" | "cookie";

export interface PresentedCredential {
  value: string;
  source: CredentialSource;
}

/**
 * Picks the credential out of a request's Authorization header or auth
 * cookie, and refuses an API token presented as a cookie.
 *
 * Both entry points into this system (GraphQL and the /uploads/ route) run
 * this, so the two cannot disagree about what counts as a credential.
 *
 * The cookie restriction is the interesting part. A JWT session cookie is
 * meant to ride along automatically — that is what keeps the web app signed
 * in. An API token is the opposite: it is a header credential handed to
 * software, and the browser never sets one. Honouring it from a cookie added
 * a session-fixation path for nothing in return — plant an attacker's token
 * as a victim's `token` cookie and the victim's browser silently acts as the
 * attacker's account, so every note and entity they write lands in the
 * attacker's campaigns while the UI shows them signed in as themselves.
 * SameSite=Lax narrows how that cookie can be planted; it does not make
 * honouring it a good idea.
 *
 * Returns null when nothing usable was presented, which callers treat
 * exactly like an anonymous request.
 */
export function readPresentedCredential(headers: {
  authorization: string | null;
  cookie: string | null;
  parseCookie: (cookie: string | null) => string | null;
}): PresentedCredential | null {
  const { authorization } = headers;

  if (authorization?.startsWith("Bearer ")) {
    const value = authorization.slice("Bearer ".length).trim();

    return value ? { value, source: "header" } : null;
  }

  const cookieValue = headers.parseCookie(headers.cookie);

  if (!cookieValue) {
    return null;
  }

  if (isApiTokenValue(cookieValue)) {
    return null;
  }

  return { value: cookieValue, source: "cookie" };
}
