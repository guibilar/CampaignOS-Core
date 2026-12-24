import { readFileSync, renameSync, writeFileSync } from "node:fs";

import { ValidationError } from "@campaignos/domain";
import type { DiceRollGroupInput } from "@campaignos/domain";

import { isProductionMode } from "../../../config/runtimeMode";

/**
 * TEST-ONLY dice seam for the browser e2e suite (apps/web/e2e).
 *
 * Every die the API rolls normally comes from the Web Crypto CSPRNG
 * (packages/domain's rollDice). A browser spec asserting "the check fails,
 * so the lamp goes out" cannot work against that, so the suite can queue the
 * exact faces the next rolls will show. Each queued entry is ONE roll: the
 * faces of its dice in the order DiceRoll.roll draws them (group by group,
 * die by die). A roll arriving with the queue empty rolls normally, and a
 * roll with more dice than its entry has faces rolls the rest normally.
 *
 * It is impossible to switch on in production, by two independent locks:
 *
 *  - NODE_ENV must be explicitly `development` or `test` (the same
 *    isProductionMode switch that keeps GraphiQL and introspection off), and
 *  - CAMPAIGNOS_E2E_DICE_SCRIPT_FILE must name the queue file.
 *
 * Neither alone does anything, and there is no GraphQL or HTTP surface at all:
 * the queue is a JSON file only the e2e harness (its control server, POST
 * /_dice) writes. When the seam is active the API says so once at boot.
 */
export interface DiceScript {
  /** The faces queued for the next roll, or null to roll for real. */
  next(): number[] | null;
}

export const DICE_SCRIPT_FILE_ENV = "CAMPAIGNOS_E2E_DICE_SCRIPT_FILE";

/** The queue file's shape: one array of die faces per upcoming roll. */
export type DiceScriptQueue = number[][];

export function fileDiceScript(path: string): DiceScript {
  return {
    next() {
      let queue: DiceScriptQueue;
      try {
        queue = JSON.parse(readFileSync(path, "utf8")) as DiceScriptQueue;
      } catch {
        return null; // no file (yet), or mid-write: roll for real
      }
      if (!Array.isArray(queue) || queue.length === 0) return null;
      const [head, ...rest] = queue;
      // Read-modify-write within one synchronous turn of the event loop, so
      // two rolls in this process can never take the same entry; the rename
      // keeps a concurrent reader from seeing half a file.
      const tmp = `${path}.${process.pid}.tmp`;
      writeFileSync(tmp, JSON.stringify(rest));
      renameSync(tmp, path);
      return Array.isArray(head) ? head : null;
    },
  };
}

/** The seam, or null — always null unless both locks above are open. */
export function diceScriptFromEnv(
  env: NodeJS.ProcessEnv = process.env,
): DiceScript | null {
  const path = env[DICE_SCRIPT_FILE_ENV];
  // `?? ""`: isProductionMode's parameter defaults to process.env.NODE_ENV,
  // so passing undefined straight through would read the wrong environment.
  if (!path || isProductionMode(env.NODE_ENV ?? "")) return null;
  return fileDiceScript(path);
}

function cryptoUnitFloat(): number {
  const buffer = new Uint32Array(1);
  crypto.getRandomValues(buffer);
  return buffer[0] / 0x1_0000_0000;
}

/**
 * The `rng` DiceRoll.roll takes, drawing `faces` in order. DiceRoll scales a
 * draw as `floor(rng() * sides) + 1`, so a face f of an s-sided die is
 * returned as the middle of its bucket, (f - 0.5) / s.
 */
export function scriptedRng(
  groups: DiceRollGroupInput[],
  faces: number[],
): () => number {
  const sidesInOrder = groups.flatMap((group) =>
    Array.from({ length: group.count }, () => group.sides),
  );
  let index = 0;
  return () => {
    const sides = sidesInOrder[index];
    const face = faces[index];
    index += 1;
    if (face === undefined || sides === undefined) return cryptoUnitFloat();
    if (!Number.isInteger(face) || face < 1 || face > sides) {
      throw new ValidationError(
        `E2E dice script: face ${face} does not fit a d${sides}.`,
      );
    }
    return (face - 0.5) / sides;
  };
}
