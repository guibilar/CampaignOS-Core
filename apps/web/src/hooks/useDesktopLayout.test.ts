import { act, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { minWindowHeight } from "../lib/windowSnap";
import { readLocalWorkspaceWrite } from "../lib/workspaceClock";
import { MAX_LAYOUT_PRESETS, useDesktopLayout } from "./useDesktopLayout";
import type { LayoutMap } from "./useDesktopLayout";

const DEFAULTS: LayoutMap = {
  npcs: { x: 28, y: 24, width: 310, height: 280, hidden: false, z: 2 },
  notes: { x: 526, y: 362, width: 360, height: 240, hidden: true, z: 1 },
};

beforeEach(() => {
  localStorage.clear();
});

describe("useDesktopLayout", () => {
  // Blocked site data throws a SecurityError on every access; a full quota
  // throws on write. Writes happen inside state updaters, so an unguarded
  // one crashed the desktop on its first window action.
  it("keeps working when storage writes throw", () => {
    const { result } = renderHook(() => useDesktopLayout("camp-1", DEFAULTS));
    const setItem = vi
      .spyOn(Storage.prototype, "setItem")
      .mockImplementation(() => {
        throw new DOMException("blocked", "SecurityError");
      });
    const removeItem = vi
      .spyOn(Storage.prototype, "removeItem")
      .mockImplementation(() => {
        throw new DOMException("blocked", "SecurityError");
      });

    try {
      act(() => result.current.toggle("notes"));
      act(() => result.current.savePreset("Combat"));
      act(() => result.current.reset());
    } finally {
      setItem.mockRestore();
      removeItem.mockRestore();
    }

    expect(result.current.layout.notes.hidden).toBe(DEFAULTS.notes.hidden);
    expect(result.current.presets.Combat).toBeDefined();
  });

  it("drops malformed entries from a stored layout instead of crashing on them", () => {
    localStorage.setItem(
      "campaignos:desktop:camp-1",
      JSON.stringify({
        notes: null,
        maps: { x: "far", y: 0, width: 300, height: 200, hidden: false, z: 3 },
        npcs: { x: 1, y: 2, width: 310, height: 280, hidden: false, z: 4 },
      }),
    );

    const { result } = renderHook(() => useDesktopLayout("camp-1", DEFAULTS));

    // The bad entries fall back to the defaults (or vanish); the good one
    // is kept.
    expect(result.current.layout.notes).toEqual(DEFAULTS.notes);
    expect(result.current.layout.maps).toBeUndefined();
    expect(result.current.layout.npcs.x).toBe(1);
    expect(() => act(() => result.current.toggle("notes"))).not.toThrow();
  });

  it("starts from the provided defaults when nothing is stored", () => {
    const { result } = renderHook(() => useDesktopLayout("camp-1", DEFAULTS));

    expect(result.current.layout).toEqual(DEFAULTS);
  });

  it("toggle flips hidden and brings a newly-opened window to front", () => {
    const { result } = renderHook(() => useDesktopLayout("camp-1", DEFAULTS));

    act(() => result.current.toggle("notes"));

    expect(result.current.layout.notes.hidden).toBe(false);
    expect(result.current.layout.notes.z).toBeGreaterThan(DEFAULTS.npcs.z);
  });

  it("toggle hides an open window without changing its z", () => {
    const { result } = renderHook(() => useDesktopLayout("camp-1", DEFAULTS));

    act(() => result.current.toggle("npcs"));

    expect(result.current.layout.npcs.hidden).toBe(true);
    expect(result.current.layout.npcs.z).toBe(DEFAULTS.npcs.z);
  });

  it("bringToFront raises z above every other window", () => {
    const { result } = renderHook(() => useDesktopLayout("camp-1", DEFAULTS));

    act(() => result.current.bringToFront("notes"));

    expect(result.current.layout.notes.z).toBeGreaterThan(
      result.current.layout.npcs.z,
    );
  });

  // Fires on every pointerdown inside a window, so the already-on-top case
  // has to be free: no new layout object (React bails out of the re-render)
  // and no JSON.stringify of the whole layout into localStorage.
  it("bringToFront is a no-op when the window is already on top", () => {
    const { result } = renderHook(() => useDesktopLayout("camp-1", DEFAULTS));
    const before = result.current.layout;

    act(() => result.current.bringToFront("npcs"));

    expect(result.current.layout).toBe(before);
    expect(localStorage.getItem("campaignos:desktop:camp-1")).toBeNull();
  });

  // What a finished drag/resize gesture calls once on pointerup — the
  // gesture itself drives the DOM directly and never touches state.
  it("commitGeometry applies and persists a finished gesture", () => {
    const { result } = renderHook(() => useDesktopLayout("camp-1", DEFAULTS));

    act(() => result.current.commitGeometry("npcs", { x: 200, y: 150 }));

    expect(result.current.layout.npcs).toMatchObject({ x: 200, y: 150 });
    const stored = JSON.parse(
      localStorage.getItem("campaignos:desktop:camp-1")!,
    );
    expect(stored.npcs).toMatchObject({ x: 200, y: 150 });
  });

  it("commitGeometry ignores an id that is no longer in the layout", () => {
    const { result } = renderHook(() => useDesktopLayout("camp-1", DEFAULTS));
    const before = result.current.layout;

    act(() => result.current.commitGeometry("gone", { x: 1, y: 1 }));

    expect(result.current.layout).toBe(before);
  });

  it("persists toggle to localStorage, readable by a fresh hook instance", () => {
    const { result, unmount } = renderHook(() =>
      useDesktopLayout("camp-1", DEFAULTS),
    );
    act(() => result.current.toggle("notes"));
    unmount();

    const { result: fresh } = renderHook(() =>
      useDesktopLayout("camp-1", DEFAULTS),
    );
    expect(fresh.current.layout.notes.hidden).toBe(false);
  });

  it("reset restores defaults, in memory and in storage", () => {
    const { result } = renderHook(() => useDesktopLayout("camp-1", DEFAULTS));
    act(() => result.current.toggle("notes"));
    act(() => result.current.reset());

    expect(result.current.layout).toEqual(DEFAULTS);
    expect(
      JSON.parse(localStorage.getItem("campaignos:desktop:camp-1") ?? "null"),
    ).toEqual(DEFAULTS);
  });

  it("openWindow inserts a new id at the given defaults, unhidden and on top", () => {
    const { result } = renderHook(() => useDesktopLayout("camp-1", DEFAULTS));

    act(() =>
      result.current.openWindow("entity:1", {
        x: 10,
        y: 20,
        width: 300,
        height: 200,
      }),
    );

    expect(result.current.layout["entity:1"]).toMatchObject({
      x: 10,
      y: 20,
      width: 300,
      height: 200,
      hidden: false,
    });
    expect(result.current.layout["entity:1"].z).toBeGreaterThan(
      DEFAULTS.npcs.z,
    );
  });

  it("openWindow on an already-open id brings it to front without resetting position", () => {
    const { result } = renderHook(() => useDesktopLayout("camp-1", DEFAULTS));

    act(() =>
      result.current.openWindow("entity:1", {
        x: 10,
        y: 20,
        width: 300,
        height: 200,
      }),
    );
    act(() => result.current.commitGeometry("entity:1", { x: 555, y: 666 }));
    act(() => result.current.bringToFront("npcs"));
    act(() =>
      result.current.openWindow("entity:1", {
        x: 0,
        y: 0,
        width: 999,
        height: 999,
      }),
    );

    expect(result.current.layout["entity:1"]).toMatchObject({
      x: 555,
      y: 666,
    });
    expect(result.current.layout["entity:1"].z).toBeGreaterThan(
      result.current.layout.npcs.z,
    );
  });

  it("closeWindow removes the id from the layout entirely", () => {
    const { result } = renderHook(() => useDesktopLayout("camp-1", DEFAULTS));

    act(() =>
      result.current.openWindow("entity:1", {
        x: 10,
        y: 20,
        width: 300,
        height: 200,
      }),
    );
    act(() => result.current.closeWindow("entity:1"));

    expect(result.current.layout["entity:1"]).toBeUndefined();
    const stored = JSON.parse(
      localStorage.getItem("campaignos:desktop:camp-1")!,
    );
    expect(stored["entity:1"]).toBeUndefined();
  });

  it("reset restores static defaults but leaves dynamically-opened windows alone", () => {
    const { result } = renderHook(() => useDesktopLayout("camp-1", DEFAULTS));

    act(() => result.current.toggle("notes"));
    act(() =>
      result.current.openWindow("entity:1", {
        x: 10,
        y: 20,
        width: 300,
        height: 200,
      }),
    );
    act(() => result.current.reset());

    expect(result.current.layout.npcs).toEqual(DEFAULTS.npcs);
    expect(result.current.layout.notes).toEqual(DEFAULTS.notes);
    expect(result.current.layout["entity:1"]).toMatchObject({
      x: 10,
      y: 20,
    });
    const stored = JSON.parse(
      localStorage.getItem("campaignos:desktop:camp-1")!,
    );
    expect(stored["entity:1"]).toBeDefined();
  });

  it("savePreset snapshots the current layout under a name", () => {
    const { result } = renderHook(() => useDesktopLayout("camp-1", DEFAULTS));

    act(() => result.current.commitGeometry("npcs", { x: 200, y: 150 }));
    act(() => result.current.savePreset("Session Prep"));

    expect(result.current.presets["Session Prep"].npcs).toMatchObject({
      x: 200,
      y: 150,
    });
    const stored = JSON.parse(
      localStorage.getItem("campaignos:desktop:camp-1:presets")!,
    );
    expect(stored["Session Prep"].npcs).toMatchObject({ x: 200, y: 150 });
  });

  it("applyPreset restores a saved arrangement", () => {
    const { result } = renderHook(() => useDesktopLayout("camp-1", DEFAULTS));

    act(() => result.current.commitGeometry("npcs", { x: 200, y: 150 }));
    act(() => result.current.savePreset("Session Prep"));
    act(() => result.current.commitGeometry("npcs", { x: 999, y: 999 }));
    act(() => result.current.applyPreset("Session Prep"));

    expect(result.current.layout.npcs).toMatchObject({ x: 200, y: 150 });
  });

  it("applyPreset keeps a window with unsaved work open even when the preset has it closed", () => {
    const { result } = renderHook(() => useDesktopLayout("camp-1", DEFAULTS));

    // Saved while notes was closed.
    act(() => result.current.savePreset("Quiet"));
    act(() => result.current.toggle("notes"));
    act(() => result.current.setWindowUnsaved("notes", true));
    act(() => result.current.applyPreset("Quiet"));

    expect(result.current.layout.notes.hidden).toBe(false);

    // And once the draft is gone, the preset closes it as usual.
    act(() => result.current.setWindowUnsaved("notes", false));
    act(() => result.current.applyPreset("Quiet"));
    expect(result.current.layout.notes.hidden).toBe(true);
  });

  it("marks a reset as a local layout edit even with no dynamic windows open", () => {
    const { result } = renderHook(() => useDesktopLayout("camp-1", DEFAULTS));
    localStorage.clear();

    act(() => result.current.reset());

    expect(readLocalWorkspaceWrite("camp-1")?.layout).toBeDefined();
  });

  it("doesn't mark the server's own layout or presets as unsent local edits", () => {
    const { result } = renderHook(() => useDesktopLayout("camp-1", DEFAULTS));

    act(() => result.current.hydrateLayout({ ...DEFAULTS }));
    act(() => result.current.hydratePresets({ Combat: { ...DEFAULTS } }));

    expect(readLocalWorkspaceWrite("camp-1")).toBeNull();
  });

  it("applyPreset falls back to defaults for static ids the preset doesn't mention", () => {
    // Simulate a preset that only ever captured one window (e.g. saved
    // before "notes" existed) by writing a partial snapshot directly.
    localStorage.setItem(
      "campaignos:desktop:camp-1:presets",
      JSON.stringify({ Partial: { npcs: DEFAULTS.npcs } }),
    );
    const { result } = renderHook(() => useDesktopLayout("camp-1", DEFAULTS));

    act(() => result.current.applyPreset("Partial"));

    expect(result.current.layout.notes).toEqual(DEFAULTS.notes);
  });

  // A preset can only position a dynamic window (an entity, a form) while it
  // is open — its content isn't in the preset. Applying one used to drop
  // every open dynamic window it didn't mention, unmounting a dirty form and
  // the Layouts window that had just applied it.
  it("applyPreset keeps open dynamic windows and drops closed ones it names", () => {
    const { result } = renderHook(() => useDesktopLayout("camp-1", DEFAULTS));
    const geometry = { x: 40, y: 40, width: 300, height: 200 };

    act(() => result.current.openWindow("entity:old", geometry));
    act(() => result.current.savePreset("With old"));
    act(() => result.current.closeWindow("entity:old"));
    act(() => result.current.openWindow("note-form:new", geometry));

    act(() => result.current.applyPreset("With old"));

    expect(result.current.layout["note-form:new"]).toBeDefined();
    expect(result.current.layout["entity:old"]).toBeUndefined();
    // Raised above the arrangement rather than buried under it.
    const zs = Object.values(result.current.layout).map((entry) => entry.z);
    expect(result.current.layout["note-form:new"].z).toBe(Math.max(...zs));
  });

  it("drops malformed window-manager fields from a stored layout", () => {
    localStorage.setItem(
      "campaignos:desktop:camp-1",
      JSON.stringify({
        npcs: {
          x: 1,
          y: 2,
          width: 310,
          height: 280,
          hidden: false,
          z: 4,
          maximized: "yes",
          minimized: 1,
          restore: {},
        },
      }),
    );

    const { result } = renderHook(() => useDesktopLayout("camp-1", DEFAULTS));

    expect(result.current.layout.npcs).toEqual({
      x: 1,
      y: 2,
      width: 310,
      height: 280,
      hidden: false,
      z: 4,
    });
  });

  it("applyPreset is a no-op for an unknown name", () => {
    const { result } = renderHook(() => useDesktopLayout("camp-1", DEFAULTS));

    act(() => result.current.commitGeometry("npcs", { x: 200, y: 150 }));
    act(() => result.current.applyPreset("Nonexistent"));

    expect(result.current.layout.npcs).toMatchObject({ x: 200, y: 150 });
  });

  it("persists presets to localStorage, readable by a fresh hook instance", () => {
    const { result, unmount } = renderHook(() =>
      useDesktopLayout("camp-1", DEFAULTS),
    );
    act(() => result.current.savePreset("Session Prep"));
    unmount();

    const { result: fresh } = renderHook(() =>
      useDesktopLayout("camp-1", DEFAULTS),
    );
    expect(fresh.current.presets["Session Prep"]).toBeDefined();
  });

  it("renamePreset keeps the snapshot and its position in the list", () => {
    const { result } = renderHook(() => useDesktopLayout("camp-1", DEFAULTS));

    act(() => result.current.savePreset("First"));
    act(() => result.current.savePreset("Second"));
    act(() => result.current.renamePreset("First", "Renamed"));

    expect(Object.keys(result.current.presets)).toEqual(["Renamed", "Second"]);
    expect(result.current.presets.Renamed).toBeDefined();
    expect(result.current.presets.First).toBeUndefined();
  });

  it("renamePreset ignores an unknown name", () => {
    const { result } = renderHook(() => useDesktopLayout("camp-1", DEFAULTS));
    act(() => result.current.savePreset("First"));
    const before = result.current.presets;

    act(() => result.current.renamePreset("Nope", "Whatever"));

    expect(result.current.presets).toBe(before);
  });

  it("renamePreset refuses to overwrite an existing name", () => {
    const { result } = renderHook(() => useDesktopLayout("camp-1", DEFAULTS));
    act(() => result.current.savePreset("First"));
    act(() => result.current.savePreset("Second"));

    act(() => result.current.renamePreset("First", "Second"));

    // Both survive — renaming onto a taken name used to collapse the two
    // entries and silently destroy one.
    expect(Object.keys(result.current.presets)).toEqual(["First", "Second"]);
  });

  it("deletePreset removes one and persists the removal", () => {
    const { result, unmount } = renderHook(() =>
      useDesktopLayout("camp-1", DEFAULTS),
    );
    act(() => result.current.savePreset("Doomed"));
    act(() => result.current.deletePreset("Doomed"));
    unmount();

    const { result: fresh } = renderHook(() =>
      useDesktopLayout("camp-1", DEFAULTS),
    );
    expect(fresh.current.presets.Doomed).toBeUndefined();
  });

  it("hydratePresets replaces the local set with the server's", () => {
    const { result } = renderHook(() => useDesktopLayout("camp-1", DEFAULTS));
    act(() => result.current.savePreset("Local only"));

    act(() => result.current.hydratePresets({ "From server": DEFAULTS }));

    expect(Object.keys(result.current.presets)).toEqual(["From server"]);
  });

  it("hydrateLayout overwrites the layout wholesale and persists it", () => {
    const { result } = renderHook(() => useDesktopLayout("camp-1", DEFAULTS));

    act(() => result.current.commitGeometry("npcs", { x: 999, y: 999 }));
    act(() =>
      result.current.hydrateLayout({
        npcs: { x: 1, y: 2, width: 3, height: 4, hidden: false, z: 5 },
      }),
    );

    expect(result.current.layout.npcs).toMatchObject({ x: 1, y: 2 });
    const stored = JSON.parse(
      localStorage.getItem("campaignos:desktop:camp-1")!,
    );
    expect(stored.npcs).toMatchObject({ x: 1, y: 2 });
  });

  it("hydrateLayout falls back to defaults for static ids it doesn't mention", () => {
    const { result } = renderHook(() => useDesktopLayout("camp-1", DEFAULTS));

    act(() => result.current.hydrateLayout({ npcs: DEFAULTS.npcs }));

    expect(result.current.layout.notes).toEqual(DEFAULTS.notes);
  });

  describe("workspace second pass", () => {
    it("toggle seeds a catalog window missing from the layout from its default", () => {
      localStorage.setItem(
        "campaignos:desktop:camp-1",
        JSON.stringify({ npcs: DEFAULTS.npcs }),
      );
      const { result } = renderHook(() =>
        useDesktopLayout("camp-1", { npcs: DEFAULTS.npcs }),
      );
      // An id with no layout entry and no default: nothing to toggle.
      expect(() => act(() => result.current.toggle("notes"))).not.toThrow();
      expect(result.current.layout.notes).toBeUndefined();

      const { result: seeded } = renderHook(() =>
        useDesktopLayout("camp-3", DEFAULTS),
      );
      act(() => {
        // A layout from before "notes" existed has no entry for it.
        seeded.current.closeWindow("notes");
      });
      act(() => seeded.current.toggle("notes"));
      expect(seeded.current.layout.notes).toMatchObject({ hidden: false });
    });

    it("refuses a new preset past the server's cap but still replaces one", () => {
      const { result } = renderHook(() => useDesktopLayout("camp-1", DEFAULTS));
      for (let index = 0; index < MAX_LAYOUT_PRESETS; index += 1) {
        act(() => {
          result.current.savePreset(`L${index}`);
        });
      }
      let saved = true;
      act(() => {
        saved = result.current.savePreset("one too many");
      });
      expect(saved).toBe(false);
      expect(Object.keys(result.current.presets)).toHaveLength(
        MAX_LAYOUT_PRESETS,
      );

      act(() => result.current.toggle("notes"));
      act(() => {
        saved = result.current.savePreset("L0");
      });
      expect(saved).toBe(true);
      expect(result.current.presets.L0.notes.hidden).toBe(false);
    });

    it("does not mark presets when a preset is re-saved unchanged", () => {
      const { result } = renderHook(() => useDesktopLayout("camp-1", DEFAULTS));
      act(() => {
        result.current.savePreset("A");
      });
      localStorage.removeItem("campaignos:desktop:camp-1:dirty");

      act(() => {
        result.current.savePreset("A");
      });

      expect(readLocalWorkspaceWrite("camp-1")?.presets).toBeUndefined();
    });

    it("hydratePresets drops presets that are not layouts and bad entries inside them", () => {
      const { result } = renderHook(() => useDesktopLayout("camp-1", DEFAULTS));
      act(() =>
        result.current.hydratePresets({
          good: { npcs: DEFAULTS.npcs, broken: null },
          bad: null,
          list: [],
        } as never),
      );

      expect(Object.keys(result.current.presets)).toEqual(["good"]);
      expect(Object.keys(result.current.presets.good)).toEqual(["npcs"]);
    });

    it("reset keeps a window with unsaved work open", () => {
      const { result } = renderHook(() => useDesktopLayout("camp-1", DEFAULTS));
      act(() => result.current.toggle("notes"));
      act(() => result.current.setWindowUnsaved("notes", true));

      act(() => result.current.reset());

      expect(result.current.layout.notes.hidden).toBe(false);
      expect(result.current.layout.npcs).toMatchObject({
        x: DEFAULTS.npcs.x,
        y: DEFAULTS.npcs.y,
      });
    });

    it("writes only its own changes over what another tab stored", () => {
      const { result } = renderHook(() => useDesktopLayout("camp-1", DEFAULTS));
      act(() =>
        result.current.openWindow("entity:mine", {
          x: 0,
          y: 0,
          width: 300,
          height: 200,
        }),
      );
      // Another tab of the same campaign opened a window of its own.
      const stored = JSON.parse(
        localStorage.getItem("campaignos:desktop:camp-1") ?? "{}",
      ) as LayoutMap;
      localStorage.setItem(
        "campaignos:desktop:camp-1",
        JSON.stringify({
          ...stored,
          "entity:theirs": {
            x: 5,
            y: 5,
            width: 300,
            height: 200,
            hidden: false,
            z: 9,
          },
        }),
      );

      act(() => result.current.toggle("notes"));
      act(() => result.current.closeWindow("entity:mine"));

      const after = JSON.parse(
        localStorage.getItem("campaignos:desktop:camp-1") ?? "{}",
      ) as LayoutMap;
      expect(after["entity:theirs"]).toBeDefined();
      expect(after["entity:mine"]).toBeUndefined();
      expect(after.notes.hidden).toBe(false);
    });

    it("hydrateLayout fits the server's layout to the board and returns what it installed", () => {
      const { result } = renderHook(() => useDesktopLayout("camp-1", DEFAULTS));
      let installed: LayoutMap = {};
      act(() => {
        installed = result.current.hydrateLayout(
          {
            npcs: {
              x: 1800,
              y: 24,
              width: 310,
              height: 280,
              hidden: false,
              z: 2,
            },
          },
          { width: 800, height: 600 },
        );
      });

      expect(installed.npcs.x).toBeLessThanOrEqual(800 - installed.npcs.width);
      expect(result.current.layout).toEqual(installed);
    });
  });

  it("scopes storage per campaign id", () => {
    const { result: campaignA } = renderHook(() =>
      useDesktopLayout("camp-a", DEFAULTS),
    );
    act(() => campaignA.current.toggle("notes"));

    const { result: campaignB } = renderHook(() =>
      useDesktopLayout("camp-b", DEFAULTS),
    );
    expect(campaignB.current.layout.notes.hidden).toBe(true);
  });

  describe("minimize", () => {
    it("rolls a window down to the taskbar without closing it", () => {
      const { result } = renderHook(() => useDesktopLayout("camp-1", DEFAULTS));

      act(() => result.current.minimize("npcs"));

      expect(result.current.layout.npcs.minimized).toBe(true);
      expect(result.current.layout.npcs.hidden).toBe(false);
    });

    it("restoreWindow brings it back and puts it on top", () => {
      const { result } = renderHook(() => useDesktopLayout("camp-1", DEFAULTS));

      act(() => result.current.minimize("npcs"));
      act(() => result.current.restoreWindow("npcs"));

      expect(result.current.layout.npcs.minimized).toBe(false);
      expect(result.current.layout.npcs.z).toBeGreaterThan(
        result.current.layout.notes.z,
      );
    });

    // Reopening from the desktop nav has to show the window, not hand back
    // an invisible one that's still rolled down.
    it("toggling a minimized-then-closed window back open un-minimizes it", () => {
      const { result } = renderHook(() => useDesktopLayout("camp-1", DEFAULTS));

      act(() => result.current.minimize("npcs"));
      act(() => result.current.toggle("npcs"));
      act(() => result.current.toggle("npcs"));

      expect(result.current.layout.npcs).toMatchObject({
        hidden: false,
        minimized: false,
      });
    });

    it("openWindow un-minimizes an existing dynamic window", () => {
      const { result } = renderHook(() => useDesktopLayout("camp-1", DEFAULTS));
      const geometry = { x: 10, y: 20, width: 300, height: 200 };

      act(() => result.current.openWindow("entity:1", geometry));
      act(() => result.current.minimize("entity:1"));
      act(() => result.current.openWindow("entity:1", geometry));

      expect(result.current.layout["entity:1"].minimized).toBe(false);
    });
  });

  describe("maximize", () => {
    const BOARD = { width: 1000, height: 600 };

    it("fills the board and remembers where it came from", () => {
      const { result } = renderHook(() => useDesktopLayout("camp-1", DEFAULTS));

      act(() => result.current.toggleMaximize("npcs", BOARD));

      expect(result.current.layout.npcs).toMatchObject({
        x: 0,
        y: 0,
        width: 1000,
        height: 600,
        maximized: true,
        restore: {
          x: DEFAULTS.npcs.x,
          y: DEFAULTS.npcs.y,
          width: DEFAULTS.npcs.width,
          height: DEFAULTS.npcs.height,
        },
      });
    });

    it("un-maximizing returns to the captured geometry", () => {
      const { result } = renderHook(() => useDesktopLayout("camp-1", DEFAULTS));

      act(() => result.current.toggleMaximize("npcs", BOARD));
      act(() => result.current.toggleMaximize("npcs", BOARD));

      expect(result.current.layout.npcs).toMatchObject({
        x: DEFAULTS.npcs.x,
        y: DEFAULTS.npcs.y,
        width: DEFAULTS.npcs.width,
        height: DEFAULTS.npcs.height,
        maximized: false,
      });
    });

    it("survives a reload", () => {
      const { result, unmount } = renderHook(() =>
        useDesktopLayout("camp-1", DEFAULTS),
      );
      act(() => result.current.toggleMaximize("npcs", BOARD));
      unmount();

      const { result: fresh } = renderHook(() =>
        useDesktopLayout("camp-1", DEFAULTS),
      );
      expect(fresh.current.layout.npcs.maximized).toBe(true);
    });

    it("snapWindow sizes a window to the requested half", () => {
      const { result } = renderHook(() => useDesktopLayout("camp-1", DEFAULTS));

      act(() => result.current.snapWindow("npcs", "right", BOARD));

      expect(result.current.layout.npcs).toMatchObject({
        x: 500,
        y: 0,
        width: 500,
        height: 600,
        maximized: false,
      });
    });

    // A quarter of a 400px board is 200px, under chat's floor — so the corner
    // snap hands it its floor and lands it against the bottom edge instead.
    it("snapWindow keeps a corner-snapped chat above its own floor", () => {
      const SHORT = { width: 1000, height: 400 };
      const { result } = renderHook(() => useDesktopLayout("camp-1", DEFAULTS));

      act(() =>
        result.current.openWindow("chat", {
          x: 0,
          y: 0,
          width: 360,
          height: 300,
        }),
      );
      act(() => result.current.snapWindow("chat", "bottomLeft", SHORT));

      const chat = result.current.layout.chat;
      expect(chat.height).toBe(minWindowHeight("chat"));
      expect(chat.y + chat.height).toBe(SHORT.height);
    });

    // Snapping from one edge to another used to capture the half as the
    // restore point, so un-maximizing returned a half-size window.
    it("keeps the pre-snap geometry across snaps from edge to edge", () => {
      const { result } = renderHook(() => useDesktopLayout("camp-1", DEFAULTS));

      act(() => result.current.snapWindow("npcs", "left", BOARD));
      act(() => result.current.snapWindow("npcs", "max", BOARD));
      act(() => result.current.toggleMaximize("npcs", BOARD));

      expect(result.current.layout.npcs).toMatchObject({
        x: DEFAULTS.npcs.x,
        y: DEFAULTS.npcs.y,
        width: DEFAULTS.npcs.width,
        height: DEFAULTS.npcs.height,
      });
    });

    // A half-snapped window that gets maximized should fall back to the half
    // it was occupying, not to wherever it sat before the snap.
    it("un-maximizing a half-snapped window returns to the half", () => {
      const { result } = renderHook(() => useDesktopLayout("camp-1", DEFAULTS));

      act(() => result.current.snapWindow("npcs", "left", BOARD));
      act(() => result.current.toggleMaximize("npcs", BOARD));
      act(() => result.current.toggleMaximize("npcs", BOARD));

      expect(result.current.layout.npcs).toMatchObject({
        x: 0,
        width: 500,
        height: 600,
      });
    });
  });

  describe("arrange", () => {
    const BOARD = { width: 1000, height: 600 };

    it("tiles every window that is on the board", () => {
      const { result } = renderHook(() => useDesktopLayout("camp-1", DEFAULTS));

      act(() => result.current.toggle("notes"));
      act(() => result.current.arrange("tile", BOARD));

      expect(result.current.layout.npcs.x).not.toBe(
        result.current.layout.notes.x,
      );
      expect(result.current.layout.npcs.width).toBe(
        result.current.layout.notes.width,
      );
    });

    it("leaves closed and minimized windows out of the arrangement", () => {
      const { result } = renderHook(() => useDesktopLayout("camp-1", DEFAULTS));

      act(() => result.current.arrange("cascade", BOARD));

      // "notes" ships hidden in DEFAULTS, so cascading shouldn't move it.
      expect(result.current.layout.notes).toMatchObject({
        x: DEFAULTS.notes.x,
        y: DEFAULTS.notes.y,
      });
    });

    // The reachable half of the per-window floor bug: `arrange` persists
    // immediately, and clampAll — the only other thing that would notice a
    // window too short for its own content — doesn't run again until the board
    // is resized, so a bad tile survived every reload until then.
    it("tiles chat no shorter than its own floor", () => {
      const SHORT = { width: 1000, height: 400 };
      const { result } = renderHook(() => useDesktopLayout("camp-1", DEFAULTS));

      act(() => result.current.toggle("notes"));
      act(() =>
        result.current.openWindow("chat", {
          x: 0,
          y: 0,
          width: 360,
          height: 300,
        }),
      );
      act(() => result.current.arrange("tile", SHORT));

      // Three windows is a 2x2 grid: 200px cells, which chat's composer does
      // not fit in and an ordinary window is welcome to.
      expect(result.current.layout.chat.height).toBe(minWindowHeight("chat"));
      expect(result.current.layout.npcs.height).toBe(192);
    });

    it("cascades chat no shorter than its own floor", () => {
      const SHORT = { width: 600, height: 290 };
      const { result } = renderHook(() => useDesktopLayout("camp-1", DEFAULTS));

      act(() =>
        result.current.openWindow("chat", {
          x: 0,
          y: 0,
          width: 360,
          height: 300,
        }),
      );
      act(() => result.current.arrange("cascade", SHORT));

      expect(result.current.layout.chat.height).toBe(minWindowHeight("chat"));
      expect(result.current.layout.npcs.height).toBe(250);
    });

    it("clears maximized so the arranged geometry is the real one", () => {
      const { result } = renderHook(() => useDesktopLayout("camp-1", DEFAULTS));

      act(() => result.current.toggleMaximize("npcs", BOARD));
      act(() => result.current.arrange("tile", BOARD));

      expect(result.current.layout.npcs.maximized).toBe(false);
    });
  });

  describe("showDesktop", () => {
    it("minimizes everything on the board, then brings it all back", () => {
      const { result } = renderHook(() => useDesktopLayout("camp-1", DEFAULTS));

      act(() => result.current.showDesktop());
      expect(result.current.layout.npcs.minimized).toBe(true);

      act(() => result.current.showDesktop());
      expect(result.current.layout.npcs.minimized).toBe(false);
    });

    it("does not reopen closed windows", () => {
      const { result } = renderHook(() => useDesktopLayout("camp-1", DEFAULTS));

      act(() => result.current.showDesktop());
      act(() => result.current.showDesktop());

      expect(result.current.layout.notes.hidden).toBe(true);
    });
  });

  describe("clampAll", () => {
    const NARROW = { width: 500, height: 400 };

    it("pulls a window stranded off the board back into view", () => {
      const { result } = renderHook(() => useDesktopLayout("camp-1", DEFAULTS));

      act(() => result.current.commitGeometry("npcs", { x: 1800, y: 1200 }));
      act(() => result.current.clampAll(NARROW));

      const npcs = result.current.layout.npcs;
      expect(npcs.x + npcs.width).toBeLessThanOrEqual(NARROW.width);
      expect(npcs.y + npcs.height).toBeLessThanOrEqual(NARROW.height);
    });

    // A clamp is the app fitting windows to the screen, not an edit: stamped,
    // it landed before the server's answer on every load and made the local
    // copy look newer than any snapshot saved on another device.
    it("does not stamp the local-write clock", () => {
      localStorage.setItem(
        "campaignos:desktop:camp-1",
        JSON.stringify({
          npcs: {
            x: 1800,
            y: 1200,
            width: 310,
            height: 280,
            hidden: false,
            z: 2,
          },
        }),
      );
      const { result } = renderHook(() => useDesktopLayout("camp-1", DEFAULTS));

      act(() => result.current.clampAll(NARROW));

      expect(result.current.layout.npcs.x).toBeLessThan(1800);
      expect(readLocalWorkspaceWrite("camp-1")).toBeNull();
    });

    // Most resizes make the board bigger, where nothing needs to move — and
    // that path must not re-render the board or rewrite localStorage.
    it("is a no-op when every window already fits", () => {
      const { result } = renderHook(() => useDesktopLayout("camp-1", DEFAULTS));
      const before = result.current.layout;

      act(() => result.current.clampAll({ width: 4000, height: 3000 }));

      expect(result.current.layout).toBe(before);
    });

    it("re-fits a maximized window to the new board size", () => {
      const { result } = renderHook(() => useDesktopLayout("camp-1", DEFAULTS));

      act(() =>
        result.current.toggleMaximize("npcs", { width: 1600, height: 900 }),
      );
      act(() => result.current.clampAll(NARROW));

      expect(result.current.layout.npcs).toMatchObject({
        x: 0,
        y: 0,
        width: NARROW.width,
        height: NARROW.height,
        maximized: true,
      });
    });

    // A board of zero size means the element isn't laid out yet (a hidden
    // tab, the first ResizeObserver tick before paint). Clamping against it
    // would collapse every window to the minimum.
    it("ignores a board that has not been measured yet", () => {
      const { result } = renderHook(() => useDesktopLayout("camp-1", DEFAULTS));
      const before = result.current.layout;

      act(() => result.current.clampAll({ width: 0, height: 0 }));

      expect(result.current.layout).toBe(before);
    });
  });

  // A raise used to be a plain `maxZ + 1`, which is persisted to localStorage
  // and the server, so a long session could push an ordinary window's inline
  // z-index past --z-window-focused (500) and --z-overlay (1000) and paint it
  // over the Start Menu and every dropdown.
  it("keeps z inside the token layer scale across many raises", () => {
    const { result } = renderHook(() => useDesktopLayout("camp-1", DEFAULTS));

    for (let i = 0; i < 600; i += 1) {
      act(() => result.current.bringToFront(i % 2 === 0 ? "npcs" : "notes"));
    }

    expect(
      Math.max(...Object.values(result.current.layout).map((w) => w.z)),
    ).toBeLessThan(500);
  });

  // Layouts persisted before minimize/maximize existed — and every server
  // snapshot saved by an older client — have none of the new keys.
  it("loads a layout persisted without the new window-state fields", () => {
    localStorage.setItem(
      "campaignos:desktop:camp-1",
      JSON.stringify({
        npcs: { x: 5, y: 6, width: 100, height: 90, hidden: false, z: 4 },
      }),
    );

    const { result } = renderHook(() => useDesktopLayout("camp-1", DEFAULTS));

    expect(result.current.layout.npcs).toMatchObject({ x: 5, y: 6 });
    expect(result.current.layout.npcs.minimized).toBeUndefined();
    expect(result.current.layout.npcs.maximized).toBeUndefined();
  });

  describe("pointer gestures", () => {
    // A drag measures the board and the window once, up front, and writes
    // back to windowEl.style from there on, so both elements have to be real
    // and have to report a size. jsdom gives every element a 0x0 rect, hence
    // the stubs.
    function setUpBoard() {
      const boardEl = document.createElement("div");
      const windowEl = document.createElement("div");
      boardEl.appendChild(windowEl);
      document.body.appendChild(boardEl);

      boardEl.getBoundingClientRect = () =>
        ({
          left: 0,
          top: 0,
          right: 1000,
          bottom: 800,
          width: 1000,
          height: 800,
        }) as DOMRect;
      windowEl.getBoundingClientRect = () =>
        ({
          left: 28,
          top: 24,
          right: 338,
          bottom: 304,
          width: 310,
          height: 280,
        }) as DOMRect;
      return { boardEl, windowEl };
    }

    function pointerAt(type: string, clientX: number, clientY: number) {
      // jsdom has no PointerEvent constructor; the handlers only read
      // clientX/clientY, which MouseEvent carries.
      return new MouseEvent(type, { clientX, clientY, bubbles: true });
    }

    const grab = { clientX: 100, clientY: 40 } as React.PointerEvent;

    afterEach(() => {
      document.body.innerHTML = "";
    });

    it("commits the dragged position on pointerup", () => {
      const { result } = renderHook(() => useDesktopLayout("camp-1", DEFAULTS));
      const { boardEl, windowEl } = setUpBoard();

      act(() => {
        result.current.startDrag("npcs", grab, boardEl, windowEl);
      });
      act(() => {
        window.dispatchEvent(pointerAt("pointermove", 300, 200));
        window.dispatchEvent(pointerAt("pointerup", 300, 200));
      });

      expect(result.current.layout.npcs).toMatchObject({ x: 228, y: 184 });
    });

    // Dragging a maximized window pulls it back down to its restored size
    // under the cursor. Both halves of that have to survive the commit: the
    // size it goes back to, and the position the drag actually ended at.
    it("commits both the restored size and the dragged position when a maximized window is dragged", () => {
      const { result } = renderHook(() => useDesktopLayout("camp-1", DEFAULTS));
      const { boardEl, windowEl } = setUpBoard();

      act(() =>
        result.current.toggleMaximize("npcs", { width: 1000, height: 800 }),
      );
      act(() => {
        result.current.startDrag("npcs", grab, boardEl, windowEl);
      });
      act(() => {
        window.dispatchEvent(pointerAt("pointermove", 400, 300));
        window.dispatchEvent(pointerAt("pointerup", 400, 300));
      });

      expect(result.current.layout.npcs).toMatchObject({
        // Centred under the cursor horizontally (the window is grabbed by the
        // middle of its title bar once it un-maximizes), 24px below it.
        x: 400 - DEFAULTS.npcs.width / 2,
        y: 300 - 16,
        width: DEFAULTS.npcs.width,
        height: DEFAULTS.npcs.height,
        maximized: false,
      });
    });

    // A snapped window moved by hand is a free window again: the next snap
    // has to capture where it is now, not un-snap to its pre-first-snap size.
    it("drops a stale restore point when a snapped window is dragged", () => {
      const { result } = renderHook(() => useDesktopLayout("camp-1", DEFAULTS));
      const { boardEl, windowEl } = setUpBoard();

      act(() =>
        result.current.snapWindow("npcs", "left", { width: 1000, height: 600 }),
      );
      expect(result.current.layout.npcs.restore).toBeDefined();
      act(() => {
        result.current.startDrag("npcs", grab, boardEl, windowEl);
      });
      act(() => {
        window.dispatchEvent(pointerAt("pointermove", 300, 200));
        window.dispatchEvent(pointerAt("pointerup", 300, 200));
      });

      expect(result.current.layout.npcs.restore).toBeUndefined();
    });

    // The OS can revoke a touch mid-drag — an edge swipe, palm rejection —
    // which fires pointercancel and never pointerup. Before this was handled,
    // the move listener stayed bound to window forever and the window went on
    // tracking a pointer that wasn't pressed.
    it("stops tracking the pointer after pointercancel", () => {
      const { result } = renderHook(() => useDesktopLayout("camp-1", DEFAULTS));
      const { boardEl, windowEl } = setUpBoard();

      act(() => {
        result.current.startDrag("npcs", grab, boardEl, windowEl);
      });
      act(() => {
        window.dispatchEvent(pointerAt("pointermove", 300, 200));
      });
      // The gesture moves the window with a transform rather than by writing
      // left/top — a translate costs the browser no layout, which matters
      // when the window holds a map or a force graph.
      expect(windowEl.style.transform).not.toBe("");

      act(() => {
        window.dispatchEvent(pointerAt("pointercancel", 300, 200));
      });
      // Cancelling drops the transform, which puts the window straight back
      // where its (unchanged) committed geometry says it is.
      expect(windowEl.style.transform).toBe("");

      act(() => {
        window.dispatchEvent(pointerAt("pointermove", 700, 600));
      });

      expect(windowEl.style.transform).toBe("");
      // Nothing was committed, so the layout still holds the pre-drag
      // geometry rather than wherever the cancelled gesture got to.
      expect(result.current.layout.npcs).toMatchObject({ x: 28, y: 24 });
    });

    it("clears the snap preview when a drag is cancelled", () => {
      const { result } = renderHook(() => useDesktopLayout("camp-1", DEFAULTS));
      const { boardEl, windowEl } = setUpBoard();
      const zones: (string | null)[] = [];

      act(() => {
        result.current.startDrag("npcs", grab, boardEl, windowEl, (zone) =>
          zones.push(zone),
        );
      });
      act(() => {
        // Hard against the left edge — arms the half-snap preview.
        window.dispatchEvent(pointerAt("pointermove", 2, 400));
        window.dispatchEvent(pointerAt("pointercancel", 2, 400));
      });

      expect(zones.at(-1)).toBeNull();
      // A cancelled drag must not apply the zone it had armed.
      expect(result.current.layout.npcs).toMatchObject({ x: 28, y: 24 });
    });

    it("stops resizing after pointercancel", () => {
      const { result } = renderHook(() => useDesktopLayout("camp-1", DEFAULTS));
      const { boardEl, windowEl } = setUpBoard();

      act(() => {
        result.current.startResize("npcs", grab, boardEl, windowEl);
      });
      act(() => {
        window.dispatchEvent(pointerAt("pointermove", 200, 140));
        window.dispatchEvent(pointerAt("pointercancel", 200, 140));
      });

      const afterCancel = windowEl.style.width;
      act(() => {
        window.dispatchEvent(pointerAt("pointermove", 900, 700));
      });

      expect(windowEl.style.width).toBe(afterCancel);
      expect(result.current.layout.npcs).toMatchObject({
        width: 310,
        height: 280,
      });
      // And the DOM is put back to the committed size, not left drawn at
      // the size the cancelled gesture had reached.
      expect(windowEl.style.width).toBe("310px");
      expect(windowEl.style.height).toBe("280px");
    });

    it("hands back a teardown that drops an in-flight gesture", () => {
      const { result } = renderHook(() => useDesktopLayout("camp-1", DEFAULTS));
      const { boardEl, windowEl } = setUpBoard();

      let endGesture: () => void = () => {};
      act(() => {
        endGesture = result.current.startDrag("npcs", grab, boardEl, windowEl);
      });
      act(() => endGesture());
      act(() => {
        window.dispatchEvent(pointerAt("pointermove", 700, 600));
        window.dispatchEvent(pointerAt("pointerup", 700, 600));
      });

      expect(result.current.layout.npcs).toMatchObject({ x: 28, y: 24 });
    });
  });

  // clampAll only runs on a board resize and skips closed windows, so each
  // mutator that puts a window on the board fits it to the board as it is now.
  describe("fitting windows to the board as they open", () => {
    const LAPTOP = { width: 1000, height: 600 };
    const board = () => LAPTOP;

    it("toggle reopens a window closed off-board inside the board", () => {
      localStorage.setItem(
        "campaignos:desktop:camp-1",
        JSON.stringify({
          ...DEFAULTS,
          notes: {
            x: 1900,
            y: 900,
            width: 360,
            height: 240,
            hidden: true,
            z: 1,
          },
        }),
      );
      const { result } = renderHook(() =>
        useDesktopLayout("camp-1", DEFAULTS, board),
      );

      act(() => result.current.toggle("notes"));

      expect(result.current.layout.notes).toMatchObject({
        hidden: false,
        x: 1000 - 360,
        y: 600 - 240,
        width: 360,
        height: 240,
      });
    });

    it("leaves a closed window's stored geometry alone when it is hidden", () => {
      localStorage.setItem(
        "campaignos:desktop:camp-1",
        JSON.stringify({
          ...DEFAULTS,
          notes: {
            x: 1900,
            y: 0,
            width: 360,
            height: 240,
            hidden: false,
            z: 1,
          },
        }),
      );
      const { result } = renderHook(() =>
        useDesktopLayout("camp-1", DEFAULTS, board),
      );

      act(() => result.current.toggle("notes"));

      expect(result.current.layout.notes).toMatchObject({
        hidden: true,
        x: 1900,
      });
    });

    it("openWindow shrinks a form taller than a short board so its bottom stays reachable", () => {
      const { result } = renderHook(() =>
        useDesktopLayout("camp-1", DEFAULTS, () => ({
          width: 1200,
          height: 500,
        })),
      );

      act(() =>
        result.current.openWindow("entity-form:new", {
          x: 120,
          y: 96,
          width: 460,
          height: 680,
        }),
      );

      expect(result.current.layout["entity-form:new"]).toMatchObject({
        x: 120,
        y: 0,
        width: 460,
        height: 500,
      });
    });

    it("openWindow fits an existing off-board entry when it is raised again", () => {
      let size = { width: 2400, height: 1400 };
      const { result } = renderHook(() =>
        useDesktopLayout("camp-1", DEFAULTS, () => size),
      );
      act(() =>
        result.current.openWindow("entity:1", {
          x: 1900,
          y: 100,
          width: 300,
          height: 200,
        }),
      );
      expect(result.current.layout["entity:1"].x).toBe(1900);

      size = LAPTOP;
      act(() =>
        result.current.openWindow("entity:1", {
          x: 0,
          y: 0,
          width: 300,
          height: 200,
        }),
      );

      expect(result.current.layout["entity:1"].x).toBe(1000 - 300);
    });

    it("restoreWindow fits the window it brings back", () => {
      localStorage.setItem(
        "campaignos:desktop:camp-1",
        JSON.stringify({
          ...DEFAULTS,
          npcs: {
            x: 1500,
            y: 24,
            width: 310,
            height: 280,
            hidden: false,
            minimized: true,
            z: 2,
          },
        }),
      );
      const { result } = renderHook(() =>
        useDesktopLayout("camp-1", DEFAULTS, board),
      );

      act(() => result.current.restoreWindow("npcs"));

      expect(result.current.layout.npcs).toMatchObject({
        minimized: false,
        x: 1000 - 310,
      });
    });

    it("applyPreset fits a preset saved on a wider screen", () => {
      let size = { width: 2400, height: 1400 };
      const { result } = renderHook(() =>
        useDesktopLayout("camp-1", DEFAULTS, () => size),
      );
      act(() => result.current.commitGeometry("npcs", { x: 2000, y: 1000 }));
      act(() => result.current.savePreset("Wide"));

      size = LAPTOP;
      act(() => result.current.applyPreset("Wide"));

      expect(result.current.layout.npcs).toMatchObject({
        x: 1000 - 310,
        y: 600 - 280,
      });
    });

    it("reset fits the shipped defaults to the board", () => {
      const { result } = renderHook(() =>
        useDesktopLayout("camp-1", DEFAULTS, () => ({
          width: 300,
          height: 200,
        })),
      );

      act(() => result.current.reset());

      expect(result.current.layout.npcs).toMatchObject({
        x: 0,
        y: 0,
        width: 300,
        height: 200,
      });
      // The closed one keeps its stored geometry until it is opened.
      expect(result.current.layout.notes).toEqual(DEFAULTS.notes);
    });

    it("leaves geometry alone while the board is unmeasured", () => {
      const { result } = renderHook(() =>
        useDesktopLayout("camp-1", DEFAULTS, () => ({ width: 0, height: 0 })),
      );

      act(() =>
        result.current.openWindow("entity:1", {
          x: 5000,
          y: 5000,
          width: 300,
          height: 200,
        }),
      );

      expect(result.current.layout["entity:1"]).toMatchObject({
        x: 5000,
        y: 5000,
      });
    });
  });
});
