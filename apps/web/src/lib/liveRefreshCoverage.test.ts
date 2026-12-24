import { readdirSync } from "node:fs";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

/**
 * The client half of the live-update contract: every window either re-reads
 * when the campaign changes, or says why it does not.
 *
 * `apps/api/src/graphql/changeBroadcastCoverage.test.ts` does this for the
 * server — every `Mutation` field must appear in `MUTATION_BROADCASTS` or in
 * `NOT_BROADCAST` with a stated reason. That guarantee stops at the wire: the
 * server can publish a perfect ping for a window that never listens, and the
 * symptom is identical to not publishing at all — a window quietly showing
 * last hour's data until somebody presses refresh.
 *
 * WHAT THIS CANNOT DO, stated plainly so it is not mistaken for more than it
 * is. The server's version introspects the schema, so its list is derived and
 * cannot drift. There is no equivalent here — which resources a component
 * renders exists only in the author's head — so this is a source grep over an
 * enumerable set of files, and it proves only that somebody thought about it:
 *
 *   - It does not check that the resource list is *right*. A window watching
 *     ["NOTE"] while rendering events passes.
 *   - It does not reach tabs (`entityWindow/*Tab.tsx`), widgets, listeners or
 *     any other sub-component — only `*Window.tsx`.
 *   - It cannot tell a legitimately silent window from a forgotten one beyond
 *     requiring a sentence next to it.
 *
 * It catches the one thing worth catching: somebody added a window and never
 * considered the question.
 */

const COMPONENTS_DIR = join(
  dirname(fileURLToPath(import.meta.url)),
  "..",
  "components",
);

/**
 * Windows that deliberately do not call `useLiveRefresh`, and why.
 *
 * Three legitimate reasons, and a fourth that is a real gap kept visible.
 */
const NOT_LIVE: Record<string, string> = {
  // Write-only. A form renders the values it was opened with and closes; the
  // list behind it is what re-reads.
  "CounterFormWindow.tsx": "form, writes only",
  "EntityFormWindow.tsx": "form, writes only",
  "EventFormWindow.tsx": "form, writes only",
  "MapFormWindow.tsx": "form, writes only",
  "MarkerFormWindow.tsx": "form, writes only",
  "NoteFormWindow.tsx": "form, writes only",
  "RelationshipFormWindow.tsx": "form, writes only",
  "SessionFormWindow.tsx": "form, writes only",
  "TerritoryFormWindow.tsx": "form, writes only",
  "TimerFormWindow.tsx": "form, writes only",

  // Already live on a channel that carries the rows themselves, so a ping would
  // ask them to re-read what they were just handed. Same argument as
  // NOT_BROADCAST's first block on the server.
  "ChatWindow.tsx": "campaignChatMessage carries the messages",
  // useCampaignDiceFeed also re-reads on SESSION/ENTITY pings, since those
  // change which rolls a viewer may see — the hook, not the window, calls it.
  "DiceRollsWindow.tsx": "campaignDiceRolled carries the rolls",
  "TimersWindow.tsx": "campaignTimerChanged carries the timers",
  "SoundboardWindow.tsx": "soundscapeChanged carries the mix",

  // Renders nothing that another member can change.
  "ImageWindow.tsx": "shows one image it was handed",
  "LayoutPresetsWindow.tsx": "the viewer's own desktop layout",
  "ShortcutsWindow.tsx": "static reference content",
  "ThemeSettingsWindow.tsx": "the viewer's own theme preference",
};

function windowModules(): string[] {
  return readdirSync(COMPONENTS_DIR)
    .filter((name) => name.endsWith("Window.tsx"))
    .filter((name) => !name.endsWith(".test.tsx"));
}

function callsLiveRefresh(name: string): boolean {
  return readFileSync(join(COMPONENTS_DIR, name), "utf8").includes(
    "useLiveRefresh(",
  );
}

describe("live-refresh coverage", () => {
  it("every window either re-reads on a change or says why not", () => {
    const unaccounted = windowModules().filter(
      (name) => !callsLiveRefresh(name) && !(name in NOT_LIVE),
    );

    expect(unaccounted).toEqual([]);
  });

  it("names no window that has been deleted or since gone live", () => {
    const present = new Set(windowModules());

    const stale = Object.keys(NOT_LIVE).filter(
      (name) => !present.has(name) || callsLiveRefresh(name),
    );

    // The mirror assertion. Without it the table only ever grows, and an entry
    // outliving its file is exactly the drift this is meant to prevent.
    expect(stale).toEqual([]);
  });

  it("gives a reason for every exemption", () => {
    const blank = Object.entries(NOT_LIVE)
      .filter(([, reason]) => reason.trim().length === 0)
      .map(([name]) => name);

    expect(blank).toEqual([]);
  });

  it("finds the windows it is supposed to be checking", () => {
    // A guard on the guard: a rename of the *Window.tsx convention, or a moved
    // directory, would empty the list and make every assertion above pass
    // vacuously.
    expect(windowModules().length).toBeGreaterThan(20);
  });
});
