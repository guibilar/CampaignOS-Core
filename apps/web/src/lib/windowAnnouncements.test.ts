import { describe, expect, it } from "vitest";

import { announce, phasesOf } from "./windowAnnouncements";
import type { PhaseMap } from "./windowAnnouncements";
import type { LayoutMap } from "../hooks/useDesktopLayout";

const TITLES: Record<string, string> = {
  notes: "Notes",
  maps: "Maps",
  combat: "Combat",
};

const titleFor = (id: string) => TITLES[id];

function layout(
  entries: Record<string, Partial<LayoutMap[string]>>,
): LayoutMap {
  return Object.fromEntries(
    Object.entries(entries).map(([id, overrides]) => [
      id,
      {
        x: 0,
        y: 0,
        width: 300,
        height: 200,
        hidden: false,
        z: 1,
        ...overrides,
      },
    ]),
  );
}

describe("phasesOf", () => {
  it("reads each window's state off the layout", () => {
    const phases = phasesOf(
      layout({
        notes: {},
        maps: { hidden: true },
        combat: { minimized: true },
      }),
    );

    expect(phases).toEqual({
      notes: "open",
      maps: "closed",
      combat: "minimized",
    });
  });

  // A minimized-and-maximized window is rolled down, whatever it will look
  // like when it comes back.
  it("prefers minimized over maximized", () => {
    expect(
      phasesOf(layout({ notes: { minimized: true, maximized: true } })).notes,
    ).toBe("minimized");
  });
});

describe("announce", () => {
  it("says nothing when nothing changed", () => {
    const phases: PhaseMap = { notes: "open" };

    expect(announce(phases, phases, titleFor)).toBeNull();
  });

  it("distinguishes a window opening from one being restored", () => {
    expect(announce({}, { notes: "open" }, titleFor)).toBe("Notes opened");
    expect(announce({ notes: "closed" }, { notes: "open" }, titleFor)).toBe(
      "Notes opened",
    );
    expect(announce({ notes: "minimized" }, { notes: "open" }, titleFor)).toBe(
      "Notes restored",
    );
  });

  it("names minimize, maximize and close", () => {
    expect(announce({ notes: "open" }, { notes: "minimized" }, titleFor)).toBe(
      "Notes minimized",
    );
    expect(announce({ notes: "open" }, { notes: "maximized" }, titleFor)).toBe(
      "Notes maximized",
    );
    expect(announce({ notes: "open" }, { notes: "closed" }, titleFor)).toBe(
      "Notes closed",
    );
  });

  // closeWindow deletes a dynamic window's entry outright, so it never shows
  // up in the new map at all.
  it("notices a window that vanished from the layout entirely", () => {
    expect(announce({ notes: "open" }, {}, titleFor)).toBe("Notes closed");
  });

  // Tile, cascade, show-desktop and a preset all move everything at once.
  it("summarizes a batch that shares one verb", () => {
    expect(
      announce(
        { notes: "open", maps: "open", combat: "open" },
        { notes: "minimized", maps: "minimized", combat: "minimized" },
        titleFor,
      ),
    ).toBe("3 windows minimized");
  });

  it("falls back to a shape when a batch mixes verbs", () => {
    expect(
      announce(
        { notes: "open", maps: "open" },
        { notes: "minimized", maps: "closed" },
        titleFor,
      ),
    ).toBe("Windows rearranged");
  });

  // A layout entry for a window this member's role can't see has no title;
  // announcing a raw id would be worse than saying nothing.
  it("skips windows it has no title for", () => {
    expect(announce({}, { secret: "open" }, titleFor)).toBeNull();
  });
});
