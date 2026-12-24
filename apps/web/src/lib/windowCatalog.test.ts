import { describe, expect, it } from "vitest";
import { TOGGLEABLE_WINDOW_IDS } from "@campaignos/domain";
import {
  CAMPAIGN_FEATURE_TOGGLES,
  createDefaultLayout,
  REFERENCE_VIEWPORT,
  systemUnavailableWindowIds,
  visibleWindowCatalog,
  WINDOW_CATALOG,
} from "./windowCatalog";
import type { CampaignRole } from "../gql/graphql";

describe("visibleWindowCatalog", () => {
  it.each(["OWNER", "STORYTELLER", "CO_STORYTELLER"] satisfies CampaignRole[])(
    "includes the Members window for %s",
    (role) => {
      const ids = visibleWindowCatalog(role).map((entry) => entry.id);

      expect(ids).toContain("members");
    },
  );

  it.each(["PLAYER", "OBSERVER"] satisfies CampaignRole[])(
    "excludes the Members window for %s",
    (role) => {
      const ids = visibleWindowCatalog(role).map((entry) => entry.id);

      expect(ids).not.toContain("members");
    },
  );

  it("excludes the Members window when the role is unknown", () => {
    const ids = visibleWindowCatalog(undefined).map((entry) => entry.id);

    expect(ids).not.toContain("members");
  });

  it.each([
    "OWNER",
    "STORYTELLER",
    "CO_STORYTELLER",
    "PLAYER",
    "OBSERVER",
  ] satisfies CampaignRole[])(
    "offers no Notes window to %s — it retired into Explorer",
    (role) => {
      const ids = visibleWindowCatalog(role).map((entry) => entry.id);

      expect(ids).not.toContain("notes");
    },
  );

  it.each([
    "OWNER",
    "STORYTELLER",
    "CO_STORYTELLER",
    "PLAYER",
    "OBSERVER",
    undefined,
  ] satisfies (CampaignRole | undefined)[])(
    "always includes the Relationships window for %s (view-only)",
    (role) => {
      const ids = visibleWindowCatalog(role).map((entry) => entry.id);

      expect(ids).toContain("relationships");
    },
  );

  it.each([
    "OWNER",
    "STORYTELLER",
    "CO_STORYTELLER",
    "PLAYER",
    "OBSERVER",
    undefined,
  ] satisfies (CampaignRole | undefined)[])(
    "always includes the Maps window for %s (view-only)",
    (role) => {
      const ids = visibleWindowCatalog(role).map((entry) => entry.id);

      expect(ids).toContain("maps");
    },
  );

  it("excludes windows listed in disabledWindows", () => {
    const ids = visibleWindowCatalog("OWNER", [
      "timeline",
      "relationships",
    ]).map((entry) => entry.id);

    expect(ids).not.toContain("timeline");
    expect(ids).not.toContain("relationships");
    expect(ids).toContain("explorer");
  });

  it("keeps disabledWindows and role filtering independent", () => {
    const ids = visibleWindowCatalog("PLAYER", ["maps"]).map(
      (entry) => entry.id,
    );

    expect(ids).not.toContain("maps");
    expect(ids).not.toContain("members");
    expect(ids).toContain("explorer");
  });

  it("defaults to no disabled windows when omitted", () => {
    const ids = visibleWindowCatalog("OWNER").map((entry) => entry.id);

    expect(ids).toEqual(
      expect.arrayContaining([
        "sessions",
        "timeline",
        "explorer",
        "relationships",
        "maps",
      ]),
    );
  });

  it.each([
    "OWNER",
    "STORYTELLER",
    "CO_STORYTELLER",
    "PLAYER",
    "OBSERVER",
  ] satisfies CampaignRole[])(
    "offers the Combat window to %s while a combat-capable plugin is registered",
    (role) => {
      const ids = visibleWindowCatalog(role).map((entry) => entry.id);

      expect(ids).toContain("combat");
    },
  );
});

describe("CAMPAIGN_FEATURE_TOGGLES", () => {
  it("covers every toggle the domain accepts", () => {
    // The three settings dialogs REBUILD disabledWindows by filtering this
    // list, so an id the domain accepts but this list omits is not merely
    // missing a checkbox — it is silently switched back on for every campaign
    // that had it off, the next time an owner saves.
    //
    // Asserted one way only. The list also carries `combat`, which the domain
    // does NOT accept (see TOGGLEABLE_WINDOW_IDS) even though the catalog
    // marks that window toggleable — a pre-existing mismatch that predates
    // this list and belongs to whoever reconciles it, not here.
    const ids = CAMPAIGN_FEATURE_TOGGLES.map((entry) => entry.id);

    expect(ids).toEqual(expect.arrayContaining([...TOGGLEABLE_WINDOW_IDS]));
  });

  it("keeps offering Notes, which no longer has a window of its own", () => {
    // The regression this list exists to prevent: Notes retired into
    // Explorer's notes branch, so it is gone from the catalog while the
    // feature it gates — that branch — is still real.
    expect(CAMPAIGN_FEATURE_TOGGLES.map((entry) => entry.id)).toContain(
      "notes",
    );
    expect(WINDOW_CATALOG.map((entry) => entry.id)).not.toContain("notes");
  });
});

describe("createDefaultLayout", () => {
  it("starts every catalog window closed", () => {
    const layout = createDefaultLayout();

    expect(Object.values(layout).every((entry) => entry.hidden)).toBe(true);
  });

  /**
   * The catalog and BASE_LAYOUT are two hand-maintained lists that have to
   * agree, and nothing else forces them to. A catalog entry with no geometry
   * looks perfectly healthy — the icon draws, the Start Menu lists it — until
   * someone opens it, at which point `toggle` reads `current[id].hidden` off
   * `undefined` and takes the whole desktop down with an error boundary. The
   * "starts every catalog window closed" case above walks the *layout*, so it
   * cannot see an id that never made it there; this walks the catalog.
   */
  it("ships geometry for every window in the catalog", () => {
    const layout = createDefaultLayout();
    const missing = WINDOW_CATALOG.map((entry) => entry.id).filter(
      (id) => !layout[id],
    );

    expect(missing).toEqual([]);
  });

  it("matches the shipped geometry exactly at the reference viewport", () => {
    const layout = createDefaultLayout(REFERENCE_VIEWPORT);

    expect(layout.members).toMatchObject({
      x: 356,
      y: 24,
      width: 380,
      height: 320,
    });
    expect(layout.explorer).toMatchObject({
      x: 100,
      y: 60,
      width: 640,
      height: 460,
    });
  });

  it("scales windows up on a larger-than-reference viewport", () => {
    const layout = createDefaultLayout({ width: 1920, height: 1080 });

    // 1920/1280 = 1.5x, 1080/800 = 1.35x
    expect(layout.explorer).toMatchObject({
      x: 150,
      y: 81,
      width: 960,
      height: 621,
    });
  });

  it("clamps growth on an ultrawide/4K viewport instead of scaling unbounded", () => {
    const layout = createDefaultLayout({ width: 3840, height: 2160 });

    // Both axes would scale past 3x — clamped to the 1.75x ceiling instead.
    expect(layout.explorer).toMatchObject({ width: 1120, height: 805 });
  });

  it("clamps shrinkage on a smaller-than-reference desktop viewport", () => {
    const layout = createDefaultLayout({ width: 1024, height: 800 });

    // 1024/1280 = 0.8x would go below the 0.85x floor.
    expect(layout.explorer.width).toBe(Math.round(640 * 0.85));
  });
});

describe("systemUnavailableWindowIds", () => {
  // The Combat window exists in the build because Lanternfall provides combat, but a
  // campaign only gets its own system's: offering it to a core-only or OTHER
  // table produced a window whose every action the server refused.
  it("hides Combat from a campaign with no system", () => {
    expect(systemUnavailableWindowIds(null)).toEqual(["combat"]);
  });

  it("hides Combat from a campaign whose system has no combat", () => {
    expect(systemUnavailableWindowIds("otherworld")).toEqual(["combat"]);
  });

  it("keeps Combat for a system that provides it", () => {
    expect(systemUnavailableWindowIds("lanternfall")).toEqual([]);
  });
});
