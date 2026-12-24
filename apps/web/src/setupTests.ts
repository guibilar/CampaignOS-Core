import { afterEach } from "vitest";
import { configure } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";

// Testing Library's findBy*/waitFor polling deadline (default 1000ms) is
// separate from vitest's testTimeout, and doesn't inherit it — a handful of
// tests (e.g. EntityWindow's lazy-loaded plugin character sheet, KAN-193)
// findBy content behind a React.lazy import, which can miss a 1s window
// under CI's shared/busy load even though the outer test has 20s. Raised to
// match, rather than sprinkling a per-call `timeout` option everywhere.
// Kept in lockstep with vite.config.ts's testTimeout (see its note) — this
// must never exceed that value, or a findBy* call would keep polling past
// the point vitest has already killed the test.
configure({ asyncUtilTimeout: 45000 });

// Node 22+ ships an experimental global `localStorage` gated behind
// --localstorage-file. It shadows jsdom's window.localStorage with a
// getter that silently returns undefined, breaking every test that
// touches storage. Replace it with a plain in-memory Storage.
class MemoryStorage implements Storage {
  private store = new Map<string, string>();

  get length() {
    return this.store.size;
  }

  clear() {
    this.store.clear();
  }

  getItem(key: string) {
    return this.store.has(key) ? this.store.get(key)! : null;
  }

  key(index: number) {
    return Array.from(this.store.keys())[index] ?? null;
  }

  removeItem(key: string) {
    this.store.delete(key);
  }

  setItem(key: string, value: string) {
    this.store.set(key, String(value));
  }
}

Object.defineProperty(globalThis, "localStorage", {
  value: new MemoryStorage(),
  configurable: true,
  writable: true,
});

// Without this, a write in one test (e.g. reporting a map viewport) leaks
// into every later test in the same file via the shared MemoryStorage above.
// sessionStorage too: the chat composer keeps its draft there (useChatDraft).
afterEach(() => {
  localStorage.clear();
  // Guarded: a few files run under `@vitest-environment node`.
  globalThis.sessionStorage?.clear();
});

// jsdom implements no ResizeObserver. MapCanvas uses one to keep Leaflet's
// cached container size in step with desktop-window resizing, so without a
// stub every test that renders a map throws on construction. Tests that need
// to drive a resize stub their own via vi.stubGlobal.
if (!("ResizeObserver" in globalThis)) {
  Object.defineProperty(globalThis, "ResizeObserver", {
    value: class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
    configurable: true,
    writable: true,
  });
}

// jsdom has no blob URLs, and @campaignos/ui's ImageCropper renders the
// picked file from one — so every upload test that reaches the crop step
// throws without this. Mirrors the stub in packages/ui's setupTests.
if (typeof URL.createObjectURL !== "function") {
  URL.createObjectURL = () => "blob:stub";
  URL.revokeObjectURL = () => {};
}

// Deliberately no <canvas> stub to go with it, unlike packages/ui's
// setupTests: nothing in apps/web reaches the crop encode (its upload tests
// take the "Use original" path, and the encode itself is covered by
// packages/ui/src/lib/cropImageToFile.test.ts), while MapCanvas relies on
// jsdom's getContext returning null to fall back to its estimated label
// width — a stubbed context without measureText breaks it.
