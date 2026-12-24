/**
 * "That record is not here, or is not yours."
 *
 * One class rather than a message written at each site, because the message
 * itself is a decision: "does not exist" and "exists but you cannot see it"
 * deliberately produce the *same* answer, matching how the API's own guards
 * behave. A Player probing note ids should not be able to learn which ones the
 * Storyteller is keeping by watching the wording change.
 *
 * Thrown rather than returned. Read tools used to hand back
 * `{ data: { error: "..." } }`, which reads as a successful call whose payload
 * happens to contain the word "error" — the host sees no `isError`, and the
 * hint machinery in `toErrorResult` never runs. Resources already threw. Now
 * both do, and `server.ts` turns it into an error result once.
 */
export class NotFoundError extends Error {
  constructor(readonly kind: string) {
    super(`No such ${kind}, or you cannot see it.`);
    this.name = "NotFoundError";
  }
}

export function notFound(kind: string): NotFoundError {
  return new NotFoundError(kind);
}
