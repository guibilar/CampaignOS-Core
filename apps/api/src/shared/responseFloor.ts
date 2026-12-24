/**
 * A minimum wall-clock latency a response on a credential-handling path is
 * held to.
 *
 * Both endpoints that take an email address from an unauthenticated caller
 * (login and requestReset) do measurably *more* work when the address has an
 * account than when it doesn't — a token write in one case, a failed-attempt
 * write in the other. Constant response messages and the DUMMY_PASSWORD_HASH
 * comparison in AuthenticationService.login equalize *what* comes back;
 * neither equalizes *when*, so latency alone would still separate "no such
 * account" from "wrong password".
 *
 * What a floor can and cannot do is the thing to be precise about, because
 * getting it backwards produces code that looks like a defense and never
 * runs. A floor equalizes two branches only when it sits above the branches'
 * TOTAL elapsed time — not above the *difference* between them. If the work
 * both branches share already costs more than the floor, `remaining` is
 * negative on every call, nothing ever sleeps, and the differential the floor
 * was added for is fully observable. That is exactly what happened to login,
 * where an unconditional bcrypt compare (~85ms measured in this repo) sits in
 * the middle of the window: a 100ms floor was dead code there. See
 * LOGIN_RESPONSE_FLOOR_MS in AuthenticationService.ts for the floor that path
 * uses instead, and for the structural half of that fix.
 *
 * So the rule for picking a floor is: measure the whole method on real
 * hardware, then choose a value above it. Callers whose totals differ by an
 * order of magnitude need different values, which is why this takes one.
 */

/**
 * 100ms — the default, sized for a window whose shared work is a couple of
 * indexed queries.
 *
 * PasswordResetService.requestReset is the caller it fits: a lookup, a token
 * row write, and a mail send that is deliberately *not* awaited, so the whole
 * method returns in single-digit milliseconds and 100ms comfortably covers
 * both of its branches. A path with a bcrypt compare in it does not qualify —
 * see above.
 */
export const MIN_RESPONSE_MS = 100;

/**
 * Waits until `floorMs` has elapsed since `startedAt`, or returns immediately
 * if it already has.
 *
 * Shared by AuthenticationService and PasswordResetService rather than
 * duplicated: they are one anti-enumeration policy applied at two endpoints,
 * and a copy in each is a copy that can drift. The floor itself is a
 * parameter because the two windows are not the same size — see the note on
 * totals above.
 *
 * Callers take `startedAt` before any branching and await this in a `finally`
 * so that the floor spans the whole method — thrown failures included, since
 * an error's timing is as much of an oracle as a success's.
 */
export async function enforceResponseFloor(
  startedAt: number,
  floorMs: number = MIN_RESPONSE_MS,
): Promise<void> {
  const remaining = floorMs - (Date.now() - startedAt);

  if (remaining > 0) {
    await new Promise((resolve) => setTimeout(resolve, remaining));
  }
}
