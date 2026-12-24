// The history entry the mobile shell pushes so the phone's own Back (Android's
// button and edge gesture, iOS Safari's edge swipe) has something to pop before
// it pops the campaign route itself. Lives outside MobileDesktop so code that
// navigates away from the campaign (the access-ended redirect) can step off
// the guard first instead of replacing it, which would leave the campaign
// entry sitting under the dashboard.
export const BACK_GUARD_KEY = "campaignosMobileBackGuard";

export function onBackGuardEntry(): boolean {
  const state: unknown = window.history.state;
  return (
    typeof state === "object" &&
    state !== null &&
    (state as Record<string, unknown>)[BACK_GUARD_KEY] === true
  );
}

interface SelfPop {
  consumed: boolean;
}
// Pops this module started. Each is consumed by the shell's popstate handler
// when one is mounted; otherwise it is dropped just after the pop lands, so a
// stale entry can never swallow a later, real Back press.
const selfPops: SelfPop[] = [];
// Callbacks waiting for a pop that is already in flight. A second
// history.back() while one is pending would step one entry too far — off the
// campaign itself, or out of the app when the campaign was the first page.
let inFlightPops = 0;
const afterInFlight: Array<() => void> = [];

function popSelf(after?: () => void): void {
  const token: SelfPop = { consumed: false };
  selfPops.push(token);
  inFlightPops += 1;
  const onPop = () => {
    window.removeEventListener("popstate", onPop);
    inFlightPops -= 1;
    // Dropped after this event's other listeners have run, whichever order
    // they were added in — a shell mounted after the pop began still gets to
    // consume it.
    setTimeout(() => {
      const index = selfPops.indexOf(token);
      if (index !== -1) {
        selfPops.splice(index, 1);
      }
    }, 0);
    after?.();
    if (inFlightPops === 0) {
      for (const queued of afterInFlight.splice(0)) {
        queued();
      }
    }
  };
  window.addEventListener("popstate", onPop);
  window.history.back();
}

/**
 * True when the current popstate is one this module caused (leaveBackGuard,
 * or a shell stepping off its guard on unmount), which the shell's own Back
 * handler must ignore: it is not the reader pressing Back.
 */
export function consumeSuppressedGuardPop(): boolean {
  const token = selfPops.shift();
  if (!token) {
    return false;
  }
  token.consumed = true;
  return true;
}

/**
 * Runs `then` once the reader is off the shell's guard entry: immediately when
 * they are not on one, otherwise after popping it.
 */
export function leaveBackGuard(then: () => void): void {
  if (inFlightPops > 0) {
    // Already stepping off the guard (the shell's own unmount pop, or an
    // earlier call): run once that pop lands instead of popping again.
    afterInFlight.push(then);
    return;
  }
  if (!onBackGuardEntry()) {
    then();
    return;
  }
  popSelf(then);
}

let mountedShells = 0;

/**
 * Registers a mounted mobile shell; the returned function unregisters it and,
 * if no shell is mounted again by the next microtask (StrictMode re-mounts
 * synchronously), steps off a guard entry left behind — otherwise the first
 * Back on the desktop shell after a phone→desktop swap would do nothing.
 */
export function registerMobileShell(): () => void {
  mountedShells += 1;
  return () => {
    mountedShells -= 1;
    queueMicrotask(() => {
      if (mountedShells === 0 && inFlightPops === 0 && onBackGuardEntry()) {
        popSelf();
      }
    });
  };
}
