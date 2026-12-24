import { DomainError } from "./DomainError";

/**
 * Too many attempts against a throttled operation. Distinct from
 * ValidationError so the transport can map it to TOO_MANY_REQUESTS and the
 * client can tell "slow down" apart from "your input was wrong".
 */
export class RateLimitError extends DomainError {
  constructor(
    message: string,
    /** Milliseconds until the caller may retry. */
    readonly retryAfterMs: number,
  ) {
    super(message);
  }
}
