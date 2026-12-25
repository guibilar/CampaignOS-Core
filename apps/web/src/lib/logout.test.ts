import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { clearAppLocalStorage, logoutAndReset } from "./logout";

describe("clearAppLocalStorage", () => {
  beforeEach(() => {
    localStorage.clear();
  });

  it("removes only campaignos:-prefixed keys, leaving unrelated keys intact", () => {
    localStorage.setItem("campaignos:desktop:camp-1", "{}");
    localStorage.setItem("campaignos:theme", "neon");
    localStorage.setItem("campaignos:recents:camp-1", "[]");
    localStorage.setItem("some-other-app:token", "keep-me");
    localStorage.setItem("analytics", "keep-me-too");

    clearAppLocalStorage();

    expect(localStorage.getItem("campaignos:desktop:camp-1")).toBeNull();
    expect(localStorage.getItem("campaignos:theme")).toBeNull();
    expect(localStorage.getItem("campaignos:recents:camp-1")).toBeNull();
    expect(localStorage.getItem("some-other-app:token")).toBe("keep-me");
    expect(localStorage.getItem("analytics")).toBe("keep-me-too");
  });
});

describe("clearAppLocalStorage edge cases", () => {
  it("sweeps the keys once written with a dot", () => {
    localStorage.setItem("campaignos.chat.inCharacter:camp-1", "1");

    clearAppLocalStorage();

    expect(localStorage.getItem("campaignos.chat.inCharacter:camp-1")).toBe(
      null,
    );
  });

  it("does not throw when the browser blocks storage", () => {
    const blocked = vi
      .spyOn(window, "localStorage", "get")
      .mockImplementation(() => {
        throw new DOMException("denied", "SecurityError");
      });

    expect(() => clearAppLocalStorage()).not.toThrow();
    blocked.mockRestore();
  });
});

describe("logoutAndReset", () => {
  // jsdom's window.location.assign is a non-configurable, unimplemented stub
  // that throws and can't be spied on directly. Swap the whole `location` for a
  // plain object carrying a mock assign (the only member these tests exercise).
  const realLocation = window.location;
  let assignSpy: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    localStorage.clear();
    assignSpy = vi.fn();
    Object.defineProperty(window, "location", {
      configurable: true,
      value: { ...realLocation, assign: assignSpy },
    });
  });

  afterEach(() => {
    Object.defineProperty(window, "location", {
      configurable: true,
      value: realLocation,
    });
  });

  it("awaits the logout mutation, then clears app storage and navigates to /login", async () => {
    localStorage.setItem("campaignos:desktop:camp-1", "{}");
    localStorage.setItem("keep-me", "1");

    const order: string[] = [];
    const runLogout = vi.fn().mockImplementation(async () => {
      order.push("logout");
    });
    assignSpy.mockImplementation(() => {
      order.push("assign");
    });

    await logoutAndReset(runLogout);

    expect(runLogout).toHaveBeenCalledTimes(1);
    // Server cookie cleared before the reset tears down local state.
    expect(order).toEqual(["logout", "assign"]);
    expect(localStorage.getItem("campaignos:desktop:camp-1")).toBeNull();
    expect(localStorage.getItem("keep-me")).toBe("1");
    expect(assignSpy).toHaveBeenCalledWith("/login");
  });

  // The chat composer keeps its unsent draft and whisper recipients in
  // sessionStorage, which a full reload keeps; the next user of the tab must
  // not inherit them.
  it("clears the app's sessionStorage keys too", async () => {
    sessionStorage.setItem("campaignos:chat-draft:camp-1:u1", "secret");
    sessionStorage.setItem("campaignos:chat-channel:camp-1:u1", "{}");
    sessionStorage.setItem("other-app", "keep");

    await logoutAndReset(vi.fn().mockResolvedValue(undefined));

    expect(
      sessionStorage.getItem("campaignos:chat-draft:camp-1:u1"),
    ).toBeNull();
    expect(
      sessionStorage.getItem("campaignos:chat-channel:camp-1:u1"),
    ).toBeNull();
    expect(sessionStorage.getItem("other-app")).toBe("keep");
  });

  // An invite survives the reset — its sign-in/sign-out detour ends in one —
  // while the other single-use link tokens are dropped like any other
  // per-identity state.
  it("keeps a pending invite token but clears the other link tokens", async () => {
    sessionStorage.setItem("campaignos:linkToken:invite", "invite-raw");
    sessionStorage.setItem("campaignos:linkToken:reset", "r");
    sessionStorage.setItem("campaignos:linkToken:register", "g");
    sessionStorage.setItem("campaignos:linkToken:confirmEmail", "c");
    sessionStorage.setItem("campaignos:chat-draft:camp-1:u1", "secret");

    await logoutAndReset(vi.fn().mockResolvedValue(undefined));

    expect(sessionStorage.getItem("campaignos:linkToken:invite")).toBe(
      "invite-raw",
    );
    expect(sessionStorage.getItem("campaignos:linkToken:reset")).toBeNull();
    expect(sessionStorage.getItem("campaignos:linkToken:register")).toBeNull();
    expect(
      sessionStorage.getItem("campaignos:linkToken:confirmEmail"),
    ).toBeNull();
    expect(
      sessionStorage.getItem("campaignos:chat-draft:camp-1:u1"),
    ).toBeNull();
  });

  it("navigates to a custom redirect target", async () => {
    await logoutAndReset(
      vi.fn().mockResolvedValue(undefined),
      "/login?next=%2Fx",
    );

    expect(assignSpy).toHaveBeenCalledWith("/login?next=%2Fx");
  });

  it("returns true on success", async () => {
    await expect(
      logoutAndReset(vi.fn().mockResolvedValue({ data: { logout: true } })),
    ).resolves.toBe(true);
  });

  // A failed logout leaves the HttpOnly cookie and the server session live.
  // Resetting and landing on /login would only look signed out: the next
  // person on a shared machine opens / and is signed straight back in.
  it("does not reset or redirect when the logout mutation rejects", async () => {
    localStorage.setItem("campaignos:theme", "neon");
    const runLogout = vi.fn().mockRejectedValue(new Error("network"));

    await expect(logoutAndReset(runLogout)).resolves.toBe(false);

    expect(localStorage.getItem("campaignos:theme")).toBe("neon");
    expect(assignSpy).not.toHaveBeenCalled();
  });

  // urql resolves (never rejects) a failed mutation, with the failure on
  // `result.error` — e.g. the API being down.
  it("does not reset or redirect when the mutation result carries an error", async () => {
    localStorage.setItem("campaignos:theme", "neon");
    sessionStorage.setItem("campaignos:chat-draft:camp-1:u1", "draft");
    const runLogout = vi.fn().mockResolvedValue({
      data: undefined,
      error: new Error("[Network] Failed to fetch"),
    });

    await expect(logoutAndReset(runLogout)).resolves.toBe(false);

    expect(localStorage.getItem("campaignos:theme")).toBe("neon");
    expect(sessionStorage.getItem("campaignos:chat-draft:camp-1:u1")).toBe(
      "draft",
    );
    expect(assignSpy).not.toHaveBeenCalled();
  });
});
