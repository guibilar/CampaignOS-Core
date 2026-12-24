import { describe, expect, it } from "vitest";
import {
  SEARCH_RESULT_TYPES,
  MAX_COUNTER_STEPS,
  MAX_COUNTER_NAME_LENGTH,
  MAX_COUNTER_DESCRIPTION_LENGTH,
  MAX_COUNTER_STEP_DESCRIPTION_LENGTH,
  Event,
  MAX_EVENT_PARTICIPANTS,
  MAX_TIMELINE_EVENTS,
} from "@campaignos/domain";

import {
  MAX_COUNTER_STEPS as MCP_MAX_COUNTER_STEPS,
  MAX_COUNTER_NAME_LENGTH as MCP_MAX_COUNTER_NAME_LENGTH,
  MAX_COUNTER_DESCRIPTION_LENGTH as MCP_MAX_COUNTER_DESCRIPTION_LENGTH,
  MAX_COUNTER_STEP_DESCRIPTION_LENGTH as MCP_MAX_COUNTER_STEP_DESCRIPTION_LENGTH,
} from "./tools/counterTools";
import {
  MAX_EVENT_DESCRIPTION_LENGTH,
  MAX_EVENT_OCCURRED_AT_LENGTH,
  MAX_EVENT_TITLE_LENGTH,
  MAX_EVENT_PARTICIPANTS as MCP_MAX_EVENT_PARTICIPANTS,
} from "./tools/eventTools";
import { SEARCH_RESULT_TYPES as MCP_SEARCH_RESULT_TYPES } from "./tools/readTools";
import { MAX_IMAGE_BYTES } from "./images/magicBytes";
import { TIMELINE_EVENT_CAP } from "./client/paging";

/**
 * Several bounds are mirrored out of packages/domain into the Zod shapes, so a
 * model is told a limit up front rather than discovering it through a rejected
 * write. Mirroring is the right call — the runtime package stays dependency
 * free, which is what lets it ship as a standalone stdio binary — but a
 * mirrored number drifts silently: the server keeps rejecting correctly while
 * the tool description teaches the wrong bound and the model burns a call
 * finding out.
 *
 * The import is a *devDependency*, so this file is the only place the domain
 * package is reachable from and nothing in `src` gains a runtime edge to it.
 * That keeps the rule AGENTS.md states for this package — a client of the API,
 * never a second backend — while making the drift impossible to land.
 */
describe("bounds mirrored from packages/domain", () => {
  it.each([
    ["MAX_COUNTER_STEPS", MCP_MAX_COUNTER_STEPS, MAX_COUNTER_STEPS],
    [
      "MAX_COUNTER_NAME_LENGTH",
      MCP_MAX_COUNTER_NAME_LENGTH,
      MAX_COUNTER_NAME_LENGTH,
    ],
    [
      "MAX_COUNTER_DESCRIPTION_LENGTH",
      MCP_MAX_COUNTER_DESCRIPTION_LENGTH,
      MAX_COUNTER_DESCRIPTION_LENGTH,
    ],
    [
      "MAX_COUNTER_STEP_DESCRIPTION_LENGTH",
      MCP_MAX_COUNTER_STEP_DESCRIPTION_LENGTH,
      MAX_COUNTER_STEP_DESCRIPTION_LENGTH,
    ],
  ])("%s matches the domain", (_name, mirrored, source) => {
    expect(mirrored).toBe(source);
  });

  it("search_campaign offers exactly the content types the API searches", () => {
    // The enum is mirrored for the same reason the numbers above are: a model
    // told about a type the API does not accept burns a call finding out, and
    // a type left out is a whole category it never searches.
    expect([...MCP_SEARCH_RESULT_TYPES]).toEqual([...SEARCH_RESULT_TYPES]);
  });

  it("MAX_IMAGE_BYTES matches what the image store accepts", () => {
    // LocalImageStore.MAX_BYTES, which lives in apps/api rather than the domain
    // package — asserted as a literal here so a change there at least has a
    // failing test naming this file.
    expect(MAX_IMAGE_BYTES).toBe(5 * 1024 * 1024);
  });

  it("mirrors the timeline's event cap", () => {
    // list_events reads the whole timeline, which the API caps here rather
    // than at the 500 every other unpaged list stops at.
    expect(TIMELINE_EVENT_CAP).toBe(MAX_TIMELINE_EVENTS);
  });

  it("mirrors the event participant cap", () => {
    expect(MCP_MAX_EVENT_PARTICIPANTS).toBe(MAX_EVENT_PARTICIPANTS);
  });

  // Event keeps its bounds as literals inside private validators rather than
  // exported constants, so they are pinned by behaviour: exactly the mirrored
  // length is accepted and one more is refused.
  it.each([
    ["title", MAX_EVENT_TITLE_LENGTH],
    ["occurredAt", MAX_EVENT_OCCURRED_AT_LENGTH],
    ["description", MAX_EVENT_DESCRIPTION_LENGTH],
  ] as const)("event %s accepts exactly %i characters", (field, max) => {
    const make = (length: number) =>
      Event.create({
        campaignId: "c1",
        title: "Title",
        occurredAt: "Day 1",
        sortOrder: 1,
        [field]: "x".repeat(length),
      });

    expect(() => make(max)).not.toThrow();
    expect(() => make(max + 1)).toThrow();
  });
});
