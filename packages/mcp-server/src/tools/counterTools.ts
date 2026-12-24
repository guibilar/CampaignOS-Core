import { z } from "zod";

import {
  ADVANCE_COUNTER,
  CREATE_COUNTER,
  GET_COUNTER,
  REGRESS_COUNTER,
  SET_COUNTER_PROGRESS,
  UPDATE_COUNTER,
} from "../client/operations";
import { notFound } from "../errors";
import {
  IDEMPOTENT_WRITE,
  WRITES,
  withWriteRequirement,
  writeTool,
} from "./factories";
import type { ToolDefinition } from "./types";

/**
 * Counter bounds, mirrored from packages/domain/src/counter so the model is
 * told them up front rather than discovering them through a rejected write.
 * The server validates independently — these are guidance, not the guard.
 *
 * `domainConstants.test.ts` asserts each of these against the domain package's
 * own exports, so a bound that moves there fails a test here rather than
 * quietly teaching models the wrong number.
 */
export const MAX_COUNTER_STEPS = 24;
export const MAX_COUNTER_NAME_LENGTH = 100;
export const MAX_COUNTER_DESCRIPTION_LENGTH = 1000;
export const MAX_COUNTER_STEP_DESCRIPTION_LENGTH = 200;

const counterSteps = z
  .array(
    z.object({
      index: z
        .number()
        .int()
        .min(1)
        .describe("Which step this text belongs to, counting from 1."),
      description: z
        .string()
        .max(MAX_COUNTER_STEP_DESCRIPTION_LENGTH)
        .nullable()
        .optional()
        .describe(
          "What happens when the counter reaches this step. Null clears it.",
        ),
    }),
  )
  .optional()
  .describe(
    "Consequences for individual steps, addressed by 1-based index. Sparse — steps you leave out simply have no text. Most steps of a clock have none; write them for the ones that turn.",
  );

const counterVisibility = z
  .boolean()
  .optional()
  .describe(
    "Whether the table watches this clock fill. False by default — a counter is prep until it is deliberately shown. Revealing one shows players its name, its step count and how full it is, and nothing else: the counter's description and every step's consequence remain Storyteller-only either way. A doom clock the table can see fill is doing the job a doom clock is for; the sixth step's text is not part of that.",
  );

export const createCounter: ToolDefinition = writeTool({
  name: "create_counter",
  title: "Create a counter",
  description:
    "Add a counter to a campaign: a named track of N steps that fills up. A doom clock, an investigation's progress, a ritual's remaining charges, a faction's patience.\n\nA counter is Storyteller-side unless you set `visibleToPlayers`, and even then the table sees only its name and how full it is — the counter's own description and every step's consequence stay Storyteller-only on every counter, revealed or not. So this is the right home for the outcome you do not want read early: write the real thing here rather than hinting at it in a PUBLIC entity description.",
  inputSchema: {
    campaignId: z.string(),
    name: z
      .string()
      .max(MAX_COUNTER_NAME_LENGTH)
      .describe("What the counter tracks."),
    description: z
      .string()
      .max(MAX_COUNTER_DESCRIPTION_LENGTH)
      .optional()
      .describe("What filling it means, for your own reference."),
    stepCount: z
      .number()
      .int()
      .min(1)
      .max(MAX_COUNTER_STEPS)
      .describe(
        `How many steps it takes to complete, 1 to ${MAX_COUNTER_STEPS}. A four or six step clock is the usual shape; reach for more only when each step is genuinely distinct.`,
      ),
    steps: counterSteps,
    visibleToPlayers: counterVisibility,
  },
  annotations: WRITES,
  document: CREATE_COUNTER,
  responseField: "createCounter",
});

export const updateCounter: ToolDefinition = writeTool({
  name: "update_counter",
  title: "Update a counter",
  description:
    "Change a counter's name, description, size, step consequences or whether the table can see it. Only the fields you pass are touched.\n\nResizing keeps each surviving step's text and clamps progress down if the counter shrinks below where it had filled to. `steps` replaces the consequences at the indexes you name and leaves the others alone; a step whose description is null has its text cleared. Pass null for `description` to clear the counter's own. To move a counter's progress use advance_counter, not this.",
  inputSchema: {
    id: z.string().describe("The counter's id, from list_counters."),
    name: z
      .string()
      .min(1)
      .max(MAX_COUNTER_NAME_LENGTH)
      .optional()
      .describe("Cannot be emptied."),
    description: z
      .string()
      .max(MAX_COUNTER_DESCRIPTION_LENGTH)
      .nullable()
      .optional()
      .describe("Pass null to clear it."),
    stepCount: z.number().int().min(1).max(MAX_COUNTER_STEPS).optional(),
    steps: counterSteps,
    visibleToPlayers: counterVisibility,
  },
  annotations: IDEMPOTENT_WRITE,
  document: UPDATE_COUNTER,
  responseField: "updateCounter",
  // Counter.changeDescription(null) clears the text; the old input scrub
  // dropped the null, so "clear the description" was a successful no-op.
  clearable: ["description"],
});

export const advanceCounter: ToolDefinition = withWriteRequirement({
  name: "advance_counter",
  title: "Move a counter's progress",
  description:
    "Tick a counter forward or back, or jump it to an exact value.\n\nGive `by` to move relative to where it is now — 1 (the default) ticks one step on, -1 takes one back, and larger magnitudes move further. Give `to` instead to set progress absolutely, where 0 is empty and stepCount is complete. Give at most one of them.\n\nMoving past either end stops at the end rather than failing, so ticking a full clock is a no-op. The result reports the new `filled`, whether it `isComplete`, and `currentStepDescription` — the consequence written on the step just reached, which is usually the thing worth acting on.\n\nA move of more than one step is read-then-set rather than a single mutation, because the API has no multi-step advance: two of those racing each other can lose an increment. Single steps and `to` are atomic server-side.",
  inputSchema: {
    id: z.string().describe("The counter's id, from list_counters."),
    by: z
      .number()
      .int()
      .optional()
      .describe(
        "Steps to move relative to current progress. Defaults to 1. Negative moves back.",
      ),
    to: z
      .number()
      .int()
      .min(0)
      .optional()
      .describe(
        "Absolute progress to set, from 0 to the counter's stepCount. Use instead of `by`, not alongside it.",
      ),
  },
  annotations: WRITES,
  async handler(args, context) {
    const id = args.id as string;
    const by = args.by as number | undefined;
    const to = args.to as number | undefined;

    if (by !== undefined && to !== undefined) {
      throw new Error(
        "Give either `by` or `to`, not both — they mean different things and there is no sensible way to apply them together.",
      );
    }

    if (to !== undefined) {
      const data = await context.client.request<{
        setCounterProgress: unknown;
      }>(SET_COUNTER_PROGRESS, { id, filled: to });

      return { data: data.setCounterProgress };
    }

    const step = by ?? 1;

    if (step === 0) {
      throw new Error("`by: 0` would not move the counter. Omit it or pass 1.");
    }

    // The single-step cases map onto the API's own advance/regress mutations,
    // which clamp at the ends server-side and need no prior read.
    if (step === 1 || step === -1) {
      const document = step === 1 ? ADVANCE_COUNTER : REGRESS_COUNTER;
      const data = await context.client.request<Record<string, unknown>>(
        document,
        { id },
      );

      return { data: step === 1 ? data.advanceCounter : data.regressCounter };
    }

    // A multi-step move has no mutation of its own, so it becomes a read plus
    // an absolute set. Clamped here rather than sent raw because
    // setCounterProgress *validates* its argument where advance/regress
    // silently stop at the end — without this, "advance by 3" on a clock with
    // two steps left would be an error instead of completing it.
    const current = await context.client.request<{
      counter: { filled: number; stepCount: number } | null;
    }>(GET_COUNTER, { id });

    if (!current.counter) {
      throw notFound("counter");
    }

    const target = Math.max(
      0,
      Math.min(current.counter.stepCount, current.counter.filled + step),
    );

    const data = await context.client.request<{ setCounterProgress: unknown }>(
      SET_COUNTER_PROGRESS,
      { id, filled: target },
    );

    return { data: data.setCounterProgress };
  },
});
