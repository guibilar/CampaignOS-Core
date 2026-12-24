import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { DiceRoll } from "@campaignos/domain";

import {
  DICE_SCRIPT_FILE_ENV,
  diceScriptFromEnv,
  scriptedRng,
} from "./scriptedDice";

describe("scripted e2e dice", () => {
  let dir: string;
  let file: string;

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), "dice-script-"));
    file = join(dir, "queue.json");
    writeFileSync(file, JSON.stringify([[7], [3, 4]]));
  });
  afterEach(() => rmSync(dir, { recursive: true, force: true }));

  describe("is inert outside development/test", () => {
    // The one property that matters: no environment a deployment runs in can
    // switch it on, even with the queue file named.
    for (const nodeEnv of ["production", "", undefined, "staging", "prod"]) {
      it(`NODE_ENV=${String(nodeEnv)} with the file set -> null`, () => {
        expect(
          diceScriptFromEnv({
            NODE_ENV: nodeEnv,
            [DICE_SCRIPT_FILE_ENV]: file,
          }),
        ).toBeNull();
        // ...and the queue is left untouched.
        expect(JSON.parse(readFileSync(file, "utf8"))).toEqual([[7], [3, 4]]);
      });
    }

    it("development without the file -> null", () => {
      expect(diceScriptFromEnv({ NODE_ENV: "development" })).toBeNull();
    });
  });

  it("in development with the file, hands out one roll per call, then null", () => {
    const script = diceScriptFromEnv({
      NODE_ENV: "development",
      [DICE_SCRIPT_FILE_ENV]: file,
    });
    expect(script?.next()).toEqual([7]);
    expect(script?.next()).toEqual([3, 4]);
    expect(script?.next()).toBeNull();
    expect(JSON.parse(readFileSync(file, "utf8"))).toEqual([]);
  });

  it("a missing or unreadable queue rolls for real", () => {
    const script = diceScriptFromEnv({
      NODE_ENV: "test",
      [DICE_SCRIPT_FILE_ENV]: join(dir, "absent.json"),
    });
    expect(script?.next()).toBeNull();
  });

  it("scriptedRng makes DiceRoll.roll show exactly the queued faces, group by group", () => {
    const groups = [
      { sides: 10, count: 1 },
      { sides: 10, count: 2 },
      { sides: 100, count: 1 },
    ];
    const roll = DiceRoll.roll({
      campaignId: "campaign-1",
      rollerUserId: "user-1",
      groups,
      rng: scriptedRng(groups, [10, 1, 9, 100]),
    });
    expect(roll.Groups.map((g) => g.results)).toEqual([[10], [1, 9], [100]]);
  });

  it("rolls the dice past the end of the script for real, within range", () => {
    const groups = [{ sides: 6, count: 3 }];
    const roll = DiceRoll.roll({
      campaignId: "campaign-1",
      rollerUserId: "user-1",
      groups,
      rng: scriptedRng(groups, [6]),
    });
    const [first, ...rest] = roll.Groups[0].results;
    expect(first).toBe(6);
    for (const face of rest) {
      expect(face).toBeGreaterThanOrEqual(1);
      expect(face).toBeLessThanOrEqual(6);
    }
  });

  it("refuses a face the die cannot show", () => {
    const groups = [{ sides: 10, count: 1 }];
    expect(() =>
      DiceRoll.roll({
        campaignId: "campaign-1",
        rollerUserId: "user-1",
        groups,
        rng: scriptedRng(groups, [11]),
      }),
    ).toThrow("does not fit a d10");
  });
});
