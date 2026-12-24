/**
 * Builds the variables for a mutation out of a tool's arguments.
 *
 * This is the counterpart to `compact` in ./shape, and the split between them
 * is the point. `compact` shapes what a model *reads*, where an empty value is
 * noise worth deleting. This shapes what a model *writes*, where an empty value
 * is usually the whole request: `content: ""` blanks a note body,
 * `recipientIds: []` un-targets a handout, `description: null` clears a
 * counter's text. Every one of those is a field the API distinguishes from
 * "absent" — `NoteService`, `EntityService` and `CounterService` all gate on
 * `!== undefined` — and scrubbing them produced a successful call that changed
 * nothing and said so to nobody.
 *
 * Two rules, and no recursion:
 *
 * 1. `undefined` always goes. That is the only value that genuinely means "the
 *    caller did not mention this field", since a tool's Zod shape marks
 *    everything else optional-but-present.
 * 2. `null`, `""` and `[]` survive **only** on fields the tool declared
 *    `clearable`. Elsewhere they are dropped, which keeps the old behaviour for
 *    every field where emptiness has no meaning and so keeps this change from
 *    quietly widening what each mutation receives.
 *
 * Nothing recurses, because a nested value was written by the model on purpose:
 * a step whose `description` is null is a step asking to have its consequence
 * text removed, and an `extensionValues` entry set to null is a sheet field
 * being cleared. The old recursive scrub silently ate both.
 */
export interface ToInputOptions {
  /**
   * Fields where an explicit empty value means "clear this", rather than
   * "ignore me". Naming one here is a promise that the API accepts the empty
   * form — check the service before adding to the list.
   */
  clearable?: readonly string[];
}

export function toInput(
  args: Record<string, unknown>,
  options: ToInputOptions = {},
): Record<string, unknown> {
  const clearable = new Set(options.clearable ?? []);
  const input: Record<string, unknown> = {};

  for (const [key, value] of Object.entries(args)) {
    if (value === undefined) {
      continue;
    }

    if (clearable.has(key)) {
      input[key] = value;
      continue;
    }

    if (value === null || value === "") {
      continue;
    }

    if (Array.isArray(value) && value.length === 0) {
      continue;
    }

    input[key] = value;
  }

  return input;
}
