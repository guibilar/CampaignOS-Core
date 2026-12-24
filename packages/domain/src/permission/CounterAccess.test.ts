import { describe, expect, it } from "vitest";
import {
  canViewCounter,
  canViewCounterConsequences,
  filterCountersForRole,
} from "./CounterAccess";
import type { CampaignRole } from "../campaignMember";

const WRITER_ROLES: CampaignRole[] = ["OWNER", "STORYTELLER", "CO_STORYTELLER"];
const PLAYER_ROLES: CampaignRole[] = ["PLAYER", "OBSERVER"];

const hidden = { VisibleToPlayers: false };
const revealed = { VisibleToPlayers: true };

describe("canViewCounter", () => {
  it.each(WRITER_ROLES)("shows %s a hidden counter", (role) => {
    expect(canViewCounter(hidden, role)).toBe(true);
  });

  it.each(PLAYER_ROLES)("hides an unrevealed counter from %s", (role) => {
    expect(canViewCounter(hidden, role)).toBe(false);
  });

  it.each([...WRITER_ROLES, ...PLAYER_ROLES])(
    "shows %s a revealed counter",
    (role) => {
      expect(canViewCounter(revealed, role)).toBe(true);
    },
  );
});

describe("canViewCounterConsequences", () => {
  it.each(WRITER_ROLES)("lets %s read the prep", (role) => {
    expect(canViewCounterConsequences(role)).toBe(true);
  });

  /**
   * Deliberately not derived from canViewCounter. Every revealed counter
   * passes that check for everybody, so deriving this from it would hand the
   * whole table the plot the reveal was meant to withhold.
   */
  it.each(PLAYER_ROLES)("withholds it from %s even on a reveal", (role) => {
    expect(canViewCounterConsequences(role)).toBe(false);
  });
});

describe("filterCountersForRole", () => {
  it("leaves a writer's list untouched", () => {
    const counters = [hidden, revealed];

    expect(filterCountersForRole(counters, "STORYTELLER")).toEqual(counters);
  });

  it("reduces a player's list to the revealed ones", () => {
    expect(filterCountersForRole([hidden, revealed], "PLAYER")).toEqual([
      revealed,
    ]);
  });
});
