import { normalizeDisplayText } from "../shared/displayName";
import { ValidationError } from "../shared";
import { CounterId } from "./CounterId";
import { CounterStep, CounterStepProps } from "./CounterStep";
import { assertOptionalText } from "../shared/textRules";

export const MAX_COUNTER_NAME_LENGTH = 100;
export const MAX_COUNTER_DESCRIPTION_LENGTH = 1000;
export const MIN_COUNTER_STEPS = 1;
export const MAX_COUNTER_STEPS = 24;

export interface CreateCounterProps {
  campaignId: string;
  name: string;
  description?: string | null;
  stepCount: number;
  // Per-step consequences, addressed by 1-based index. Sparse by design —
  // most steps of a clock have nothing written on them.
  steps?: CounterStepProps[];
  // See the `VisibleToPlayers` getter. Defaults false.
  visibleToPlayers?: boolean;
}

export interface RehydrateCounterProps {
  id: CounterId;
  campaignId: string;
  name: string;
  description: string | null;
  steps: CounterStep[];
  filled: number;
  visibleToPlayers: boolean;
  createdAt: Date;
  updatedAt: Date;
}

/**
 * A generic, system-agnostic campaign tracker: a named thing with N steps that
 * fills up — a doom clock, an investigation's progress, an artifact's charges.
 *
 * The counter owns an optional description of its own plus an optional
 * consequence on each individual step. Steps are `CounterStep` value objects
 * held inside this aggregate: they are always loaded, saved and replaced with
 * their counter, never addressed on their own.
 */
export class Counter {
  private constructor(
    private readonly idValue: CounterId,
    private readonly campaignIdValue: string,
    private nameValue: string,
    private descriptionValue: string | null,
    private stepsValue: CounterStep[],
    private filledValue: number,
    private visibleToPlayersValue: boolean,
    private readonly createdAtValue: Date,
    private updatedAtValue: Date,
  ) {
    this.validateName(nameValue);
    this.validateDescription(descriptionValue);
    validateSteps(stepsValue);
    this.validateFilled(filledValue, stepsValue.length);
  }

  static create(props: CreateCounterProps): Counter {
    const now = new Date();

    return new Counter(
      CounterId.create(),
      props.campaignId,
      normalizeName(props.name),
      normalizeDescription(props.description),
      buildSteps(props.stepCount, props.steps),
      0,
      // False, unlike CampaignTimer's `true`, and the difference is deliberate.
      // A timer is furniture the table is meant to watch; a counter has been
      // Storyteller-only for its whole life, and every counter already written
      // was written on the understanding that nobody else would see it.
      // Defaulting the other way would publish the campaign's secrets on
      // deploy — the same safe-default reasoning as `Entity.sheetPublic`.
      props.visibleToPlayers ?? false,
      now,
      now,
    );
  }

  static rehydrate(props: RehydrateCounterProps): Counter {
    return new Counter(
      props.id,
      props.campaignId,
      props.name,
      props.description,
      props.steps,
      props.filled,
      props.visibleToPlayers,
      props.createdAt,
      props.updatedAt,
    );
  }

  get Id(): CounterId {
    return this.idValue;
  }

  get CampaignId(): string {
    return this.campaignIdValue;
  }

  get Name(): string {
    return this.nameValue;
  }

  get Description(): string | null {
    return this.descriptionValue;
  }

  get Steps(): readonly CounterStep[] {
    return this.stepsValue;
  }

  get StepCount(): number {
    return this.stepsValue.length;
  }

  get Filled(): number {
    return this.filledValue;
  }

  get IsComplete(): boolean {
    return this.filledValue === this.stepsValue.length;
  }

  /**
   * The consequence written on the last step ticked off, or null when the
   * counter is empty or that step has no text of its own.
   */
  get CurrentStepDescription(): string | null {
    if (this.filledValue === 0) {
      return null;
    }

    return this.stepsValue[this.filledValue - 1]?.Description ?? null;
  }

  /**
   * Whether the table can see this clock filling, or only the Storyteller.
   *
   * A doom clock's whole point is that the table watches it fill — the dread
   * comes from seeing four of six segments lit and not knowing what the sixth
   * does. What it must *not* leak is that sixth step's text: revealing a
   * counter reveals its name and its fill level, never its per-step
   * consequences, which stay prep. That redaction lives at the read boundary
   * (see the API's Counter field resolvers), because the aggregate is one
   * object and the two audiences differ only in what they may read off it.
   */
  get VisibleToPlayers(): boolean {
    return this.visibleToPlayersValue;
  }

  get CreatedAt(): Date {
    return this.createdAtValue;
  }

  get UpdatedAt(): Date {
    return this.updatedAtValue;
  }

  rename(name: string): void {
    const normalized = normalizeName(name);
    this.validateName(normalized);

    this.nameValue = normalized;
    this.touch();
  }

  setVisibleToPlayers(visible: boolean): void {
    this.visibleToPlayersValue = visible;
    this.touch();
  }

  changeDescription(description: string | null): void {
    const normalized = normalizeDescription(description);
    this.validateDescription(normalized);

    this.descriptionValue = normalized;
    this.touch();
  }

  /**
   * Tick one step on. Deliberately clamps at the top rather than throwing:
   * advance/regress back the +/- buttons, and a Storyteller leaning on "+"
   * on a full clock wants a no-op, not an error banner. `setProgress` carries
   * an explicit value and does validate.
   */
  advance(): void {
    if (this.filledValue >= this.stepsValue.length) {
      return;
    }

    this.filledValue += 1;
    this.touch();
  }

  regress(): void {
    if (this.filledValue <= 0) {
      return;
    }

    this.filledValue -= 1;
    this.touch();
  }

  setProgress(filled: number): void {
    this.validateFilled(filled, this.stepsValue.length);

    this.filledValue = filled;
    this.touch();
  }

  reset(): void {
    this.filledValue = 0;
    this.touch();
  }

  /**
   * Resize the counter, keeping each surviving step's consequence text.
   *
   * `descriptions` overrides individual steps by 1-based index; any index it
   * doesn't mention keeps whatever that step already said. Shrinking a counter
   * below its current progress clamps `filled` down to the new step count —
   * otherwise a 6/6 clock resized to 4 would claim 6 of 4 steps filled.
   */
  resizeSteps(stepCount: number, descriptions?: CounterStepProps[]): void {
    const overrides = indexDescriptions(descriptions);
    // buildSteps' own range check never sees these: only indexes 1..count
    // are handed to it, so text for step 10 of a 6-step counter used to be
    // dropped while the update reported success. Create refuses the same
    // input, so update does too.
    assertIndexesWithin(overrides.keys(), validateStepCount(stepCount));

    const steps = buildSteps(
      stepCount,
      Array.from(
        { length: validateStepCount(stepCount) },
        (_unused, offset) => {
          const index = offset + 1;

          return {
            index,
            description: overrides.has(index)
              ? (overrides.get(index) ?? null)
              : (this.stepsValue[offset]?.Description ?? null),
          };
        },
      ),
    );

    this.stepsValue = steps;
    this.filledValue = Math.min(this.filledValue, steps.length);
    this.touch();
  }

  private touch(): void {
    this.updatedAtValue = new Date();
  }

  private validateName(name: string): void {
    if (name.length === 0) {
      throw new ValidationError("Counter name cannot be empty.");
    }

    if (name.length > MAX_COUNTER_NAME_LENGTH) {
      throw new ValidationError(
        `Counter name cannot exceed ${MAX_COUNTER_NAME_LENGTH} characters.`,
      );
    }
  }

  private validateDescription(description: string | null): void {
    assertOptionalText(
      description,
      "Counter description",
      MAX_COUNTER_DESCRIPTION_LENGTH,
    );
  }

  private validateFilled(filled: number, stepCount: number): void {
    if (!Number.isInteger(filled) || filled < 0 || filled > stepCount) {
      throw new ValidationError(
        `Counter progress must be an integer between 0 and ${stepCount}.`,
      );
    }
  }
}

function normalizeName(name: string): string {
  return normalizeDisplayText(name);
}

function normalizeDescription(
  description: string | null | undefined,
): string | null {
  if (description === null || description === undefined) {
    return null;
  }

  const trimmed = description.trim();

  return trimmed.length === 0 ? null : trimmed;
}

function validateStepCount(stepCount: number): number {
  if (
    !Number.isInteger(stepCount) ||
    stepCount < MIN_COUNTER_STEPS ||
    stepCount > MAX_COUNTER_STEPS
  ) {
    throw new ValidationError(
      `A counter must have between ${MIN_COUNTER_STEPS} and ${MAX_COUNTER_STEPS} steps.`,
    );
  }

  return stepCount;
}

function indexDescriptions(
  steps: CounterStepProps[] | undefined,
): Map<number, string | null> {
  const byIndex = new Map<number, string | null>();

  // Below-range and duplicate indexes used to slip through: the range check
  // only looked for an index past the end, so text for step 0 was dropped
  // and a second entry for step 2 silently overwrote the first, while the
  // write reported success.
  for (const step of steps ?? []) {
    if (!Number.isInteger(step.index) || step.index < 1) {
      throw new ValidationError(
        `Counter step ${step.index} is not a valid step number.`,
      );
    }
    if (byIndex.has(step.index)) {
      throw new ValidationError(
        `Counter step ${step.index} is listed more than once.`,
      );
    }
    byIndex.set(step.index, step.description ?? null);
  }

  return byIndex;
}

function buildSteps(
  stepCount: number,
  steps: CounterStepProps[] | undefined,
): CounterStep[] {
  const count = validateStepCount(stepCount);
  const byIndex = indexDescriptions(steps);

  assertIndexesWithin(byIndex.keys(), count);

  return Array.from({ length: count }, (_unused, offset) =>
    CounterStep.create({
      index: offset + 1,
      description: byIndex.get(offset + 1) ?? null,
    }),
  );
}

function assertIndexesWithin(indexes: Iterable<number>, count: number): void {
  for (const index of indexes) {
    if (index > count) {
      throw new ValidationError(
        `Counter step ${index} is outside a counter of ${count} steps.`,
      );
    }
  }
}

// Rehydration comes straight off a persisted row, so the aggregate re-checks
// what the database can't: that the steps really are a contiguous 1..n run.
function validateSteps(steps: CounterStep[]): void {
  validateStepCount(steps.length);

  steps.forEach((step, offset) => {
    if (step.Index !== offset + 1) {
      throw new ValidationError(
        "Counter steps must be numbered contiguously from 1.",
      );
    }
  });
}
