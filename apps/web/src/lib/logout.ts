// Every localStorage key this app owns is written under this prefix (desktop
// layouts, presets, recents, map viewports/selection, theme preference, the
// per-campaign workspace clocks). Kept in one place so the logout reset can
// wipe exactly the app's own keys — and nothing an unrelated script on the
// same origin may have stored — on a shared browser.
import { LINK_TOKEN_KEYS_KEPT_ACROSS_RESET } from "./linkToken";

const APP_STORAGE_PREFIX = "campaignos:";
// Three keys were once written with a dot instead. They are swept too, so a
// browser that still holds one does not hand it to the next user.
const LEGACY_STORAGE_PREFIX = "campaignos.";

// A `useMutation` execute function narrowed to what logout needs: called with
// no meaningful variables, returns a promise. Kept loose so every call site
// (which each hold a differently-typed urql execute) can pass a thunk.
export type RunLogout = () => Promise<unknown>;

// Removes every `campaignos:`-prefixed entry from localStorage, leaving any
// unrelated keys untouched. Snapshots the keys first because removeItem
// mutates the collection length mid-iteration.
export function clearAppLocalStorage(): void {
  try {
    clearPrefixed(localStorage);
  } catch {
    // Storage blocked (strict privacy mode, a sandboxed frame): nothing was
    // persisted there, and throwing here would strand the user before the
    // navigation in resetAndNavigate.
  }
}

// The same sweep over sessionStorage, which survives a full reload within the
// tab just as localStorage does. The chat composer keeps its draft and chosen
// channel there, so a Storyteller who signed out mid-sentence left their
// unsent line — and its whisper recipients — waiting in the next user's
// composer.
//
// A pending invite token is the exception (LINK_TOKEN_KEYS_KEPT_ACROSS_RESET):
// sign-in, registration and the wrong-account sign-out on the invite page all
// end in this reset on their way back to `/invites`, and wiping the token
// there left the invitee on "This invite link is incomplete". It is read
// before the sweep and written back after it, byte for byte, so whatever
// expiry it carries is kept too.
export function clearAppSessionStorage(): void {
  try {
    const kept: [string, string][] = [];
    for (const key of LINK_TOKEN_KEYS_KEPT_ACROSS_RESET) {
      const value = sessionStorage.getItem(key);
      if (value !== null) {
        kept.push([key, value]);
      }
    }
    clearPrefixed(sessionStorage);
    for (const [key, value] of kept) {
      sessionStorage.setItem(key, value);
    }
  } catch {
    // Storage unavailable: nothing was persisted there either.
  }
}

function clearPrefixed(storage: Storage): void {
  const keys: string[] = [];
  for (let i = 0; i < storage.length; i += 1) {
    const key = storage.key(i);
    if (
      key?.startsWith(APP_STORAGE_PREFIX) ||
      key?.startsWith(LEGACY_STORAGE_PREFIX)
    ) {
      keys.push(key);
    }
  }
  for (const key of keys) {
    storage.removeItem(key);
  }
}

// Drops every piece of client state that belongs to one signed-in identity,
// then leaves for `destination` with a FULL-PAGE load
// (window.location.assign) rather than an in-SPA navigate.
//
// The full reload is the load-bearing part: `urqlClient` is a module singleton
// with an in-memory cache, and an in-SPA navigate leaves that cache intact. On
// a shared browser that lets a cache-first query (e.g. CampaignsDocument on the
// dashboard) serve one user's data to whoever holds the tab next. A full
// reload recreates the client with an empty cache, closing that cross-user
// leak. localStorage is cleared for the same reason — it survives a reload.
//
// Both ends of an identity change need this, not just the exit. urql's
// document cache does invalidate on mutation, but only for queries whose
// results carry a __typename the mutation also returned — and `login` returns
// nothing but `AuthPayload`/`User`, while CampaignsDocument and
// MyScenariosDocument carry neither (their `members` selection takes `userId`,
// not a nested `user`). So a sign-in on a tab that still holds the previous
// user's cache leaves those entries live and cache-first serves them straight
// to the new user. See LoginPage/RegisterPage for the entry side.
export function resetAndNavigate(destination: string): void {
  clearAppLocalStorage();
  clearAppSessionStorage();
  window.location.assign(destination);
}

/** Shown by every log-out control when the server didn't confirm the logout. */
export const LOGOUT_FAILED_MESSAGE = "Couldn't sign out. Try again.";

// True when a runLogout result reports failure: urql resolves (never rejects)
// a failed mutation, carrying the failure on `result.error`.
function isFailedResult(result: unknown): boolean {
  return (
    typeof result === "object" &&
    result !== null &&
    "error" in result &&
    Boolean((result as { error?: unknown }).error)
  );
}

// Centralised logout used by every log-out control. It:
//   1. fires (and awaits) the logout mutation so the server clears the HttpOnly
//      session cookie and revokes the account's sessions;
//   2. only once that succeeded, resets local state and leaves for
//      `redirectTo` — see resetAndNavigate above for why that is a full page
//      load.
//
// A failed logout (thrown, or urql's `result.error` — the API down, a 5xx)
// must NOT reset and redirect: the cookie and the server session are still
// live, so landing on /login would only look signed out while the next person
// on a shared machine opens / and is signed straight back in. Instead it
// returns false and leaves the UI as it is, and the caller shows
// LOGOUT_FAILED_MESSAGE so the user can try again.
export async function logoutAndReset(
  runLogout: RunLogout,
  redirectTo = "/login",
): Promise<boolean> {
  try {
    const result = await runLogout();
    if (isFailedResult(result)) {
      return false;
    }
  } catch {
    return false;
  }
  resetAndNavigate(redirectTo);
  return true;
}
