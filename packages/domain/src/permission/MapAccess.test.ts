import { describe, expect, it } from "vitest";
import type { CampaignRole } from "../campaignMember";
import { MapVisibility } from "../map/MapVisibility";
import {
  canViewMapFeature,
  canViewMapVisibility,
  readableMapVisibilities,
} from "./MapAccess";

const { PUBLIC, STORYTELLER } = MapVisibility;

describe("canViewMapVisibility", () => {
  it.each([
    ["OWNER", STORYTELLER, true],
    ["STORYTELLER", STORYTELLER, true],
    ["CO_STORYTELLER", STORYTELLER, true],
    ["PLAYER", STORYTELLER, false],
    ["OBSERVER", STORYTELLER, false],
    ["PLAYER", PUBLIC, true],
    ["OBSERVER", PUBLIC, true],
  ] satisfies Array<[CampaignRole, MapVisibility, boolean]>)(
    "%s sees a %s map: %s",
    (role, visibility, expected) => {
      expect(canViewMapVisibility(visibility, role)).toBe(expected);
    },
  );
});

describe("canViewMapFeature", () => {
  it("hides a public pin on a hidden map from players", () => {
    expect(canViewMapFeature(PUBLIC, STORYTELLER, "PLAYER")).toBe(false);
  });

  it("hides a hidden pin on a public map from players", () => {
    expect(canViewMapFeature(STORYTELLER, PUBLIC, "OBSERVER")).toBe(false);
  });

  it("shows a public pin on a public map to everyone", () => {
    expect(canViewMapFeature(PUBLIC, PUBLIC, "PLAYER")).toBe(true);
  });

  it("shows everything to the Storyteller tier", () => {
    expect(canViewMapFeature(STORYTELLER, STORYTELLER, "CO_STORYTELLER")).toBe(
      true,
    );
  });
});

describe("readableMapVisibilities", () => {
  it("is unrestricted for the Storyteller tier", () => {
    expect(readableMapVisibilities("OWNER")).toBeNull();
  });

  it("is PUBLIC only for players and observers", () => {
    expect(readableMapVisibilities("PLAYER")).toEqual([PUBLIC]);
    expect(readableMapVisibilities("OBSERVER")).toEqual([PUBLIC]);
  });
});
