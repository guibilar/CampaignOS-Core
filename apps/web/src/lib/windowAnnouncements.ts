// What a screen reader should hear when the desktop's windows change state.
// Kept DOM-free and separate from the component so the (fiddly) rules about
// what counts as a change, and what to say when several happen at once, are
// unit-testable on their own.

import type { LayoutMap } from "../hooks/useDesktopLayout";

// The states worth telling them apart. "maximized" is a distinct phase rather
// than a flag so growing to fill the desk announces, and shrinking back does
// too, without a separate comparison.
export type WindowPhase = "closed" | "open" | "minimized" | "maximized";

export type PhaseMap = Record<string, WindowPhase>;

const VERB: Record<WindowPhase, string> = {
  closed: "closed",
  open: "restored",
  minimized: "minimized",
  maximized: "maximized",
};

export function phasesOf(layout: LayoutMap): PhaseMap {
  const phases: PhaseMap = {};
  for (const [id, window] of Object.entries(layout)) {
    phases[id] = window.hidden
      ? "closed"
      : window.minimized
        ? "minimized"
        : window.maximized
          ? "maximized"
          : "open";
  }
  return phases;
}

// A window appearing for the first time in an open state is "opened", not
// "restored" — the phase it came from is the difference, and an id that wasn't
// in the previous map at all (a dynamic window that was just created) has no
// previous phase to come from.
function verbFor(previous: WindowPhase | undefined, next: WindowPhase): string {
  if (next === "open" && (previous === undefined || previous === "closed")) {
    return "opened";
  }
  return VERB[next];
}

export function announce(
  previous: PhaseMap,
  next: PhaseMap,
  titleFor: (id: string) => string | undefined,
): string | null {
  const changes: { title: string; verb: string }[] = [];

  for (const [id, phase] of Object.entries(next)) {
    if (previous[id] === phase) {
      continue;
    }
    const title = titleFor(id);
    if (!title) {
      continue;
    }
    changes.push({ title, verb: verbFor(previous[id], phase) });
  }

  // A window removed from the layout entirely (closeWindow on a dynamic one)
  // never appears in `next`, so it has to be picked up from the other side.
  for (const id of Object.keys(previous)) {
    if (id in next || previous[id] === "closed") {
      continue;
    }
    const title = titleFor(id);
    if (title) {
      changes.push({ title, verb: "closed" });
    }
  }

  if (changes.length === 0) {
    return null;
  }
  if (changes.length === 1) {
    return `${changes[0].title} ${changes[0].verb}`;
  }

  // Tile, cascade, "show desktop", applying a preset and hydrating from the
  // server all move everything at once. Reading out a dozen window names would
  // bury the point; the shape of what happened is the useful part.
  const verbs = new Set(changes.map((change) => change.verb));
  return verbs.size === 1
    ? `${changes.length} windows ${changes[0].verb}`
    : "Windows rearranged";
}
