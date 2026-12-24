/// <reference types="node" />
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

import {
  formatShortcut,
  matchShortcut,
  SHORTCUT_GROUPS,
  SHORTCUTS,
} from "./shortcuts";

function event(overrides: Partial<KeyboardEvent> & { key: string }) {
  return {
    code: "",
    altKey: false,
    ctrlKey: false,
    metaKey: false,
    shiftKey: false,
    ...overrides,
  };
}

describe("matchShortcut", () => {
  it("matches the plain Alt bindings", () => {
    expect(matchShortcut(event({ key: "ArrowLeft", altKey: true }))?.id).toBe(
      "snapLeft",
    );
    expect(matchShortcut(event({ key: "ArrowUp", altKey: true }))?.id).toBe(
      "maximize",
    );
    expect(matchShortcut(event({ key: "ArrowDown", altKey: true }))?.id).toBe(
      "minimize",
    );
  });

  // Without exact modifier matching, Alt+ArrowLeft would swallow
  // Ctrl+Alt+ArrowLeft and any future binding built on it.
  it("requires modifiers to match exactly", () => {
    expect(
      matchShortcut(event({ key: "ArrowLeft", altKey: true, ctrlKey: true })),
    ).toBeNull();
    expect(matchShortcut(event({ key: "ArrowLeft" }))).toBeNull();
  });

  it("tells the two cycle directions apart by bracket", () => {
    expect(
      matchShortcut(event({ key: "]", ctrlKey: true, altKey: true }))?.id,
    ).toBe("cycleForward");
    expect(
      matchShortcut(event({ key: "[", ctrlKey: true, altKey: true }))?.id,
    ).toBe("cycleBackward");
  });

  // Brackets sit behind AltGr or a dead key on several layouts, so `code` is
  // the stable fallback.
  it("falls back to the physical key code for the brackets", () => {
    expect(
      matchShortcut(
        event({
          key: "Dead",
          code: "BracketRight",
          ctrlKey: true,
          altKey: true,
        }),
      )?.id,
    ).toBe("cycleForward");
  });

  // A window manager grabs its own bindings before the browser sees them, so
  // preventDefault can't save a shortcut that collides with one: Alt+Backquote
  // is GNOME's switch-group (`<Alt>Above_Tab`) and KDE's
  // walk-through-windows-of-this-app, and would simply never fire.
  it("claims none of the keys a Linux window manager reserves", () => {
    const reserved = [
      { key: "`", altKey: true },
      { key: "`", altKey: true, shiftKey: true },
      { key: "Tab", altKey: true },
      { key: "Escape", altKey: true },
      { key: "Escape", ctrlKey: true, altKey: true },
      { key: "F6", altKey: true },
    ];

    for (const combo of reserved) {
      expect(matchShortcut(event(combo))).toBeNull();
    }
  });

  it("accepts either Meta or Ctrl for the palette", () => {
    expect(matchShortcut(event({ key: "k", metaKey: true }))?.id).toBe(
      "palette",
    );
    expect(matchShortcut(event({ key: "k", ctrlKey: true }))?.id).toBe(
      "palette",
    );
    expect(matchShortcut(event({ key: "K", metaKey: true }))?.id).toBe(
      "palette",
    );
  });

  it("matches close on Ctrl+Alt+W but not plain Ctrl+W", () => {
    expect(
      matchShortcut(event({ key: "w", ctrlKey: true, altKey: true }))?.id,
    ).toBe("close");
    // Ctrl+W closes the browser tab — it must never be one of ours.
    expect(matchShortcut(event({ key: "w", ctrlKey: true }))).toBeNull();
  });

  it("returns null for an unbound combination", () => {
    expect(matchShortcut(event({ key: "p", ctrlKey: true }))).toBeNull();
  });
});

describe("the shortcut table", () => {
  it("has no duplicate ids", () => {
    const ids = SHORTCUTS.map((shortcut) => shortcut.id);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it("puts every shortcut in a known group", () => {
    for (const shortcut of SHORTCUTS) {
      expect(SHORTCUT_GROUPS).toContain(shortcut.group);
    }
  });

  // Two bindings that match the same keystroke would make which one wins
  // depend on array order, silently.
  it("has no two bindings that match the same keystroke", () => {
    for (const shortcut of SHORTCUTS) {
      const { binding } = shortcut;
      const matched = matchShortcut(
        event({
          key: binding.key ?? "",
          code: binding.code ?? "",
          altKey: Boolean(binding.alt),
          ctrlKey: Boolean(binding.ctrl) || Boolean(binding.metaOrCtrl),
          shiftKey: Boolean(binding.shift),
        }),
      );
      expect(matched?.id).toBe(shortcut.id);
    }
  });

  it("formats a printable label for each", () => {
    for (const shortcut of SHORTCUTS) {
      expect(formatShortcut(shortcut)).toMatch(/\S/);
      expect(formatShortcut(shortcut)).not.toContain("Mod");
    }
  });
});

// The whole point of the table: the handler must not grow a binding that the
// shortcuts window and palette don't know to list. Every id useWindowShortcuts
// dispatches on has to come from here.
describe("useWindowShortcuts stays in sync with the table", () => {
  it("dispatches only on ids declared in SHORTCUTS", () => {
    // Read from the project root rather than `new URL(..., import.meta.url)`
    // the way breakpoints.test.ts does: Vite rewrites that form to a module
    // URL for anything it can resolve as a module, which a .ts file is (a
    // .module.css, as in that test, stays a plain asset path).
    const source = readFileSync(
      join(process.cwd(), "src/hooks/useWindowShortcuts.ts"),
      "utf-8",
    );
    const declared = new Set<string>(SHORTCUTS.map((s) => s.id));

    // `case "snapLeft":` and `id === "cycleForward"` are the two shapes the
    // dispatch uses to name a shortcut.
    const referenced = [
      ...source.matchAll(/case "([a-zA-Z]+)":/g),
      ...source.matchAll(/id === "([a-zA-Z]+)"/g),
    ].map((match) => match[1]);

    expect(referenced.length).toBeGreaterThan(0);
    for (const id of referenced) {
      expect(declared).toContain(id);
    }
  });
});
