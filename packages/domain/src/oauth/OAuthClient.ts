import { ValidationError } from "../shared";
import { OAuthClientId } from "./OAuthClientId";

/**
 * An OAuth client that registered itself, so a browser-based AI client can
 * connect without a human creating credentials for it first.
 *
 * Every client here is a **public** client: no secret, PKCE required. That is
 * not a shortcut — it is what OAuth 2.1 says to do for anything that cannot
 * keep a secret, which is every client that runs in a browser or on a user's
 * machine. A secret we issued to such a client would be a secret we knew was
 * already disclosed, and holding it would only make the token endpoint *look*
 * authenticated.
 *
 * Registration is open by design (RFC 7591 dynamic client registration) —
 * that is the entire point of the flow, since the user should not have to
 * pre-register the app they are about to connect. Registering grants nothing
 * on its own: a client with no authorization code is a row in a table. What
 * protects the user is the consent step, which names this client, and the
 * exact-match redirect check below.
 */
export const MAX_CLIENT_NAME_LENGTH = 100;
export const MAX_REDIRECT_URIS = 10;

export interface CreateOAuthClientProps {
  clientName: string;
  redirectUris: string[];
}

export interface RehydrateOAuthClientProps {
  id: OAuthClientId;
  clientName: string;
  redirectUris: string[];
  createdAt: Date;
  updatedAt: Date;
}

/**
 * Whether a redirect target is one we are willing to send a user's
 * authorization code to.
 *
 * https is required, with exactly two carve-outs that every OAuth
 * implementation needs and that are safe because they cannot leave the user's
 * own machine:
 *
 * - loopback http (`http://127.0.0.1:…`, `http://localhost:…`), which is how
 *   a native client receives the redirect;
 * - a private-use scheme (`com.example.app:/callback`), which is how a
 *   desktop or mobile app is handed one by its OS.
 *
 * Plain `http://` to anywhere else is refused: the code would cross the
 * network in the clear, and the whole flow is about not doing that.
 */
export function isAllowedRedirectUri(value: string): boolean {
  let url: URL;

  try {
    url = new URL(value);
  } catch {
    return false;
  }

  // A fragment is forbidden on a redirect_uri by RFC 6749 — the authorization
  // response appends its own, and a stored one would be silently dropped or
  // would corrupt the response.
  if (url.hash) {
    return false;
  }

  if (url.protocol === "https:") {
    return true;
  }

  if (url.protocol === "http:") {
    return (
      url.hostname === "127.0.0.1" ||
      url.hostname === "[::1]" ||
      url.hostname === "localhost"
    );
  }

  // A private-use scheme, which by RFC 8252 must be dotted and cannot be one
  // of the schemes a browser would follow.
  return url.protocol.includes(".");
}

export class OAuthClient {
  private constructor(
    private readonly idValue: OAuthClientId,
    private readonly clientNameValue: string,
    private readonly redirectUrisValue: string[],
    private readonly createdAtValue: Date,
    private readonly updatedAtValue: Date,
  ) {}

  static create(props: CreateOAuthClientProps): OAuthClient {
    const clientName = props.clientName.trim();

    if (!clientName) {
      throw new ValidationError("A client name is required.");
    }

    if (clientName.length > MAX_CLIENT_NAME_LENGTH) {
      throw new ValidationError(
        `Client name must be ${MAX_CLIENT_NAME_LENGTH} characters or fewer.`,
      );
    }

    const redirectUris = [...new Set(props.redirectUris)];

    if (redirectUris.length === 0) {
      throw new ValidationError("At least one redirect URI is required.");
    }

    if (redirectUris.length > MAX_REDIRECT_URIS) {
      throw new ValidationError(
        `A client may register at most ${MAX_REDIRECT_URIS} redirect URIs.`,
      );
    }

    const rejected = redirectUris.find((uri) => !isAllowedRedirectUri(uri));

    if (rejected) {
      throw new ValidationError(
        `"${rejected}" is not a usable redirect URI. Use https, a loopback http address, or a private-use scheme.`,
      );
    }

    return new OAuthClient(
      OAuthClientId.create(),
      clientName,
      redirectUris,
      new Date(),
      new Date(),
    );
  }

  static rehydrate(props: RehydrateOAuthClientProps): OAuthClient {
    return new OAuthClient(
      props.id,
      props.clientName,
      props.redirectUris,
      props.createdAt,
      props.updatedAt,
    );
  }

  get Id(): OAuthClientId {
    return this.idValue;
  }

  /**
   * What the user is shown on the consent screen, and it is the client's own
   * claim about itself. Nothing verifies it, which is exactly why the consent
   * screen must also show the redirect host — a client calling itself
   * "CampaignOS Official" is a string anyone can register.
   */
  get ClientName(): string {
    return this.clientNameValue;
  }

  get RedirectUris(): readonly string[] {
    return this.redirectUrisValue;
  }

  get CreatedAt(): Date {
    return this.createdAtValue;
  }

  get UpdatedAt(): Date {
    return this.updatedAtValue;
  }

  /**
   * Exact string match, deliberately — no prefix, no wildcard, no "same
   * origin is close enough".
   *
   * This is the check that decides where a user's authorization code is sent.
   * Every loosening of it that has ever been tried is an open redirect: a
   * prefix match lets `https://app.example/cb` accept
   * `https://app.example/cb.attacker.com`, and an origin match lets any path
   * on a host with an open redirect forward the code onward.
   */
  allowsRedirectUri(value: string): boolean {
    return this.redirectUrisValue.includes(value);
  }
}
