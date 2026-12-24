import { ValidationError } from "../shared";

export const MAX_COUNTER_STEP_DESCRIPTION_LENGTH = 200;

export interface CounterStepProps {
  index: number;
  description?: string | null;
}

/**
 * One segment of a `Counter` — the "step 5 — the gate cracks open" row.
 *
 * A value object with no identity of its own: steps only ever exist inside a
 * `Counter`, are addressed by their 1-based `index`, and are replaced wholesale
 * rather than mutated. The optional `description` is the consequence the
 * Storyteller wrote for reaching that step; most steps have none.
 */
export class CounterStep {
  private constructor(
    private readonly indexValue: number,
    private readonly descriptionValue: string | null,
  ) {}

  static create(props: CounterStepProps): CounterStep {
    const index = props.index;

    if (!Number.isInteger(index) || index < 1) {
      throw new ValidationError(
        "Counter step index must be a positive integer.",
      );
    }

    const description = normalizeDescription(props.description);

    if (
      description !== null &&
      description.length > MAX_COUNTER_STEP_DESCRIPTION_LENGTH
    ) {
      throw new ValidationError(
        `Counter step description cannot exceed ${MAX_COUNTER_STEP_DESCRIPTION_LENGTH} characters.`,
      );
    }

    return new CounterStep(index, description);
  }

  get Index(): number {
    return this.indexValue;
  }

  get Description(): string | null {
    return this.descriptionValue;
  }

  withIndex(index: number): CounterStep {
    return CounterStep.create({ index, description: this.descriptionValue });
  }
}

// An all-whitespace description is the same as none — collapsing it here keeps
// "does this step have a consequence?" a single null check everywhere else.
function normalizeDescription(
  description: string | null | undefined,
): string | null {
  if (description === null || description === undefined) {
    return null;
  }

  const trimmed = description.trim();

  return trimmed.length === 0 ? null : trimmed;
}
