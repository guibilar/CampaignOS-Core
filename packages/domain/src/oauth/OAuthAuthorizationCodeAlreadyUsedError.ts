import { ValidationError } from "../shared/errors";

/**
 * Raised by the repository when it loses the race to consume an
 * authorization code: another request redeemed the same code between this
 * request's read and its write. A ValidationError because it is the caller's
 * (replayed or duplicated) input being refused, not a fault — the token
 * endpoint answers it exactly like any other invalid code and has nothing to
 * log.
 */
export class OAuthAuthorizationCodeAlreadyUsedError extends ValidationError {
  constructor() {
    super("This authorization code has already been used.");
  }
}
