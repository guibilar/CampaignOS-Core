import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  BACK_GUARD_KEY,
  consumeSuppressedGuardPop,
  leaveBackGuard,
  registerMobileShell,
} from "./mobileBackGuard";

/**
 * A two-entry fake history: [campaign, guard]. `back()` lands asynchronously,
 * like a real browser, by swapping history.state and firing popstate.
 */
function installFakeHistory() {
  let onGuard = true;
  const back = vi.fn(() => {
    setTimeout(() => {
      onGuard = false;
      window.dispatchEvent(new PopStateEvent("popstate"));
    }, 0);
  });
  vi.spyOn(window.history, "state", "get").mockImplementation(() =>
    onGuard ? { [BACK_GUARD_KEY]: true } : null,
  );
  vi.spyOn(window.history, "back").mockImplementation(back);
  return back;
}

describe("mobileBackGuard", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    // Drain any suppressed-pop tokens a test left behind.
    while (consumeSuppressedGuardPop()) {
      /* drain */
    }
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it("pops the guard once when the shell unmounts and a redirect leaves the guard in the same turn", async () => {
    const back = installFakeHistory();
    const unregister = registerMobileShell();
    const navigate = vi.fn();

    // The archived campaign unmounts the shell...
    unregister();
    // ...its microtask steps off the guard...
    await Promise.resolve();
    // ...and the redirect effect asks to leave the guard too.
    leaveBackGuard(navigate);

    expect(back).toHaveBeenCalledTimes(1);
    expect(navigate).not.toHaveBeenCalled();

    await vi.runAllTimersAsync();

    expect(back).toHaveBeenCalledTimes(1);
    expect(navigate).toHaveBeenCalledTimes(1);
  });

  it("pops once when the redirect runs before the shell's unmount microtask", async () => {
    const back = installFakeHistory();
    const unregister = registerMobileShell();
    const navigate = vi.fn();

    unregister();
    leaveBackGuard(navigate);
    await Promise.resolve();

    expect(back).toHaveBeenCalledTimes(1);

    await vi.runAllTimersAsync();

    expect(back).toHaveBeenCalledTimes(1);
    expect(navigate).toHaveBeenCalledTimes(1);
  });

  it("navigates straight away when not on a guard entry", () => {
    vi.spyOn(window.history, "state", "get").mockReturnValue(null);
    const back = vi.spyOn(window.history, "back");
    const navigate = vi.fn();

    leaveBackGuard(navigate);

    expect(back).not.toHaveBeenCalled();
    expect(navigate).toHaveBeenCalledTimes(1);
  });
});
