import { describe, expect, it } from "vitest";
import { lanternCombatExtension } from "./combatExtension";

describe("sheetCommitOverrides", () => {
  const commit = lanternCombatExtension.sheetCommitOverrides!;

  it("writes a survivor's vigor back", () => {
    expect(commit({ vigorCurrent: 3, vigorMax: 9 })).toEqual({
      vigorCurrent: 3,
      vigorMax: 9,
    });
  });

  it("keeps a fall off the sheet that later copies spawn from", () => {
    expect(commit({ vigorCurrent: 0, vigorMax: 9 })).toEqual({ vigorMax: 9 });
  });
});
