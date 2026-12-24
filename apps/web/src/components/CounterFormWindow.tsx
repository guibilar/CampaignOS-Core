import type { FormEvent } from "react";
import { useState } from "react";
import { useMutation } from "urql";
import {
  CancelSaveActions,
  Checkbox,
  Form,
  FormError,
  FormField,
  Input,
  Textarea,
} from "@campaignos/ui";

import { CreateCounterDocument, UpdateCounterDocument } from "../gql/graphql";
import type { AddEditMode } from "../hooks/useAddEditWindow";
import {
  clampStepCount,
  DEFAULT_COUNTER_STEPS,
  MAX_COUNTER_STEPS,
  MIN_COUNTER_STEPS,
} from "../lib/counters";
import { changedFields } from "../lib/changedFields";
import { formatGraphQLError } from "../lib/graphqlError";
import {
  useWindowChromeSync,
  useWindowUnsavedChanges,
} from "../lib/WindowChromeContext";
import styles from "./CounterFormWindow.module.css";

export interface CounterStepRow {
  index: number;
  description?: string | null;
}

export interface CounterRow {
  id: string;
  name: string;
  description?: string | null;
  stepCount: number;
  filled: number;
  isComplete?: boolean;
  currentStepDescription?: string | null;
  visibleToPlayers?: boolean;
  steps: CounterStepRow[];
}

export interface CounterFormWindowProps {
  campaignId: string;
  mode: AddEditMode<CounterRow>;
  onSaved: () => void;
  onClose: () => void;
}

// The per-step consequence fields, one per step, seeded from whatever the
// counter already says. Held as an array of plain strings so resizing the
// counter is a slice/pad rather than a re-keyed map — text a Storyteller
// typed for step 4 stays on step 4.
function initialDescriptions(counter: CounterRow | null): string[] {
  const stepCount = counter?.stepCount ?? DEFAULT_COUNTER_STEPS;
  return Array.from(
    { length: stepCount },
    (_unused, offset) =>
      counter?.steps.find((step) => step.index === offset + 1)?.description ??
      "",
  );
}

export function CounterFormWindow({
  campaignId,
  mode,
  onSaved,
  onClose,
}: CounterFormWindowProps) {
  const [createState, createCounter] = useMutation(CreateCounterDocument);
  const [updateState, updateCounter] = useMutation(UpdateCounterDocument);

  // Forms have nothing to "refresh" — only the blocking loading state
  // applies while a save is in flight.
  useWindowChromeSync(createState.fetching || updateState.fetching);

  // Any edit since the window opened — enough for the chrome to ask before
  // Escape or the title-bar X throws it away. Cancel still closes unprompted.
  const [edited, setEdited] = useState(false);
  useWindowUnsavedChanges(edited);

  const initialCounter = mode.mode === "edit" ? mode.item : null;
  const [stepCount, setStepCount] = useState(
    initialCounter?.stepCount ?? DEFAULT_COUNTER_STEPS,
  );
  // The raw text of the number field, tracked separately from the committed
  // count. Clamping on every keystroke would make the field unusable: after
  // clearing it, an empty value reads as 0 and snaps to 1, so typing "12"
  // over it produces "112". Here an in-progress (empty or unparseable) entry
  // simply leaves the step list on its last good value, and blur re-syncs
  // the text to it.
  const [stepCountText, setStepCountText] = useState(String(stepCount));
  const [descriptions, setDescriptions] = useState<string[]>(() =>
    initialDescriptions(initialCounter),
  );
  // False for a new counter, matching the server's default: a clock is prep
  // until it is deliberately shown, and a checkbox that starts ticked is how
  // one gets revealed by accident.
  const [visibleToPlayers, setVisibleToPlayers] = useState(
    initialCounter?.visibleToPlayers ?? false,
  );

  function changeStepCount(raw: string) {
    setStepCountText(raw);

    if (raw.trim() === "" || !Number.isFinite(Number(raw))) {
      return;
    }

    const next = clampStepCount(Number(raw));
    setStepCount(next);
    // Grow with blanks, shrink by dropping the tail — but keep the dropped
    // text in state so nudging the number back up restores it.
    setDescriptions((current) =>
      next <= current.length
        ? current
        : [...current, ...Array<string>(next - current.length).fill("")],
    );
  }

  function changeDescription(offset: number, value: string) {
    setDescriptions((current) =>
      current.map((existing, index) => (index === offset ? value : existing)),
    );
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();

    const data = new FormData(event.currentTarget);
    const name = String(data.get("name") ?? "").trim();
    const description = String(data.get("description") ?? "").trim();

    if (!name) {
      return;
    }

    const steps = descriptions
      .slice(0, stepCount)
      .map((text, offset) => ({
        index: offset + 1,
        description: text.trim() || null,
      }))
      .filter((step) => step.description !== null);

    if (mode.mode === "create") {
      const result = await createCounter({
        input: {
          campaignId,
          name,
          description: description || null,
          stepCount,
          steps,
          visibleToPlayers,
        },
      });
      if (result.data?.createCounter) {
        onSaved();
        onClose();
      }
      return;
    }

    // Only what this user changed: sending the whole form from the snapshot
    // taken when it opened re-hid a clock someone revealed meanwhile and
    // reverted their description edit.
    const item = mode.item;
    const snapshotText = (index: number) =>
      item.steps
        .find((existing) => existing.index === index)
        ?.description?.trim() || null;
    // Only the steps whose text this user changed, addressed by index: the
    // aggregate keeps every index it isn't told about, so a concurrent edit
    // to another step (or a resize) by someone else survives this save. A
    // cleared step goes as an explicit null so the old consequence is dropped.
    const changedSteps = descriptions
      .slice(0, stepCount)
      .map((text, offset) => ({
        index: offset + 1,
        description: text.trim() || null,
      }))
      .filter((step) => step.description !== snapshotText(step.index));
    const stepCountChanged = stepCount !== item.stepCount;

    const result = await updateCounter({
      input: {
        id: item.id,
        ...changedFields(
          {
            name: item.name.trim(),
            description: item.description?.trim() || null,
            visibleToPlayers: item.visibleToPlayers ?? false,
          },
          { name, description: description || null, visibleToPlayers },
        ),
        // stepCount only when this user resized: re-sending the snapshot's
        // count would undo a resize made since the form opened (and clamp
        // progress with it).
        ...(stepCountChanged ? { stepCount } : {}),
        ...(changedSteps.length > 0 ? { steps: changedSteps } : {}),
      },
    });
    if (result.data?.updateCounter) {
      onSaved();
      onClose();
    }
  }

  const formError = formatGraphQLError(
    mode.mode === "create" ? createState.error : updateState.error,
  );

  return (
    <Form onSubmit={handleSubmit} onChange={() => setEdited(true)}>
      <FormError>{formError}</FormError>
      <FormField label="Name" htmlFor="counter-name">
        <Input
          id="counter-name"
          name="name"
          defaultValue={initialCounter?.name ?? ""}
          maxLength={100}
          required
        />
      </FormField>
      <FormField label="Description" htmlFor="counter-description">
        <Textarea
          id="counter-description"
          name="description"
          defaultValue={initialCounter?.description ?? ""}
          maxLength={1000}
          rows={3}
        />
      </FormField>
      {/* Placed under Description and above the steps deliberately: it is a
          statement about the whole clock, and it reads as a warning label over
          the consequence fields that follow — which are the half it does NOT
          reveal. */}
      <Checkbox
        checked={visibleToPlayers}
        onChange={(event) => setVisibleToPlayers(event.target.checked)}
        label={
          <span>
            Show this clock to the table
            <span className={styles.revealHint}>
              Players see its name and how full it is. The description and every
              step&rsquo;s consequence stay Storyteller-only.
            </span>
          </span>
        }
      />
      <FormField label="Steps" htmlFor="counter-step-count">
        <Input
          id="counter-step-count"
          name="stepCount"
          type="number"
          min={MIN_COUNTER_STEPS}
          max={MAX_COUNTER_STEPS}
          value={stepCountText}
          onChange={(event) => changeStepCount(event.target.value)}
          onBlur={() => setStepCountText(String(stepCount))}
        />
      </FormField>

      <fieldset className={styles.steps}>
        <legend className={styles.legend}>Consequences (optional)</legend>
        {descriptions.slice(0, stepCount).map((text, offset) => (
          <div className={styles.step} key={offset}>
            <label
              className={styles.stepIndex}
              htmlFor={`counter-step-${offset}`}
            >
              {offset + 1}
            </label>
            <Input
              id={`counter-step-${offset}`}
              value={text}
              maxLength={200}
              placeholder="What happens at this step?"
              onChange={(event) =>
                changeDescription(offset, event.target.value)
              }
            />
          </div>
        ))}
      </fieldset>

      <CancelSaveActions
        onCancel={onClose}
        busy={createState.fetching || updateState.fetching}
      />
    </Form>
  );
}
