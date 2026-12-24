import type { FormEvent } from "react";
import { useState } from "react";
import { MAX_TIMER_DURATION_SECONDS } from "@campaignos/domain";
import { useMutation } from "urql";
import {
  CancelSaveActions,
  Checkbox,
  Form,
  FormError,
  FormField,
  Input,
  Select,
} from "@campaignos/ui";

import {
  CreateCampaignTimerDocument,
  UpdateCampaignTimerDocument,
} from "../gql/graphql";
import type { TimerMode } from "../gql/graphql";
import type { AddEditMode } from "../hooks/useAddEditWindow";
import { parseDuration } from "../lib/duration";
import { formatGraphQLError } from "../lib/graphqlError";
import {
  useWindowChromeSync,
  useWindowUnsavedChanges,
} from "../lib/WindowChromeContext";
import styles from "./TimerFormWindow.module.css";

export interface TimerRow {
  id: string;
  label: string;
  mode: TimerMode;
  durationSeconds?: number | null;
  visibleToPlayers: boolean;
  autoAdvanceTurn?: boolean;
}

export interface TimerFormWindowProps {
  campaignId: string;
  mode: AddEditMode<TimerRow>;
  /** Campaign default turn length, used to seed a new round clock. */
  defaultTurnSeconds?: number;
  /**
   * Whether the campaign already has a round clock. At most one may exist, so
   * the mode is offered only when there isn't one (or when this very timer is
   * it) — a rejected save would be the API telling the user something the form
   * already knew.
   */
  hasRoundTimer?: boolean;
  onSaved: () => void;
  onClose: () => void;
}

const MODE_LABEL: Record<TimerMode, string> = {
  STOPWATCH: "Stopwatch — counts up",
  COUNTDOWN: "Countdown — counts down to zero",
  ROUND: "Round clock — a turn countdown that tracks combat rounds",
};

function initialDurationText(timer: TimerRow | null): string {
  if (!timer?.durationSeconds) {
    return "";
  }

  const minutes = Math.floor(timer.durationSeconds / 60);
  const seconds = timer.durationSeconds % 60;

  return `${minutes}:${String(seconds).padStart(2, "0")}`;
}

export function TimerFormWindow({
  campaignId,
  mode,
  defaultTurnSeconds = 0,
  hasRoundTimer = false,
  onSaved,
  onClose,
}: TimerFormWindowProps) {
  const [createState, createTimer] = useMutation(CreateCampaignTimerDocument);
  const [updateState, updateTimer] = useMutation(UpdateCampaignTimerDocument);

  useWindowChromeSync(createState.fetching || updateState.fetching);

  // Any edit since the window opened — enough for the chrome to ask before
  // Escape or the title-bar X throws it away. Cancel still closes unprompted.
  const [edited, setEdited] = useState(false);
  useWindowUnsavedChanges(edited);

  const initialTimer = mode.mode === "edit" ? mode.item : null;
  const [timerMode, setTimerMode] = useState<TimerMode>(
    initialTimer?.mode ?? "COUNTDOWN",
  );
  const [durationText, setDurationText] = useState(() =>
    initialDurationText(initialTimer),
  );
  const [durationError, setDurationError] = useState<string | null>(null);

  // Offered unless another timer already holds the slot.
  const roundModeAvailable = !hasRoundTimer || initialTimer?.mode === "ROUND";
  const needsDuration = timerMode === "COUNTDOWN" || timerMode === "ROUND";

  function changeMode(next: TimerMode) {
    setTimerMode(next);
    setDurationError(null);

    // Seed a fresh round clock from the campaign's default turn length, so the
    // common case is one click rather than a retyped "0:30" every campaign.
    if (next === "ROUND" && durationText.trim() === "" && defaultTurnSeconds) {
      setDurationText(
        `${Math.floor(defaultTurnSeconds / 60)}:${String(
          defaultTurnSeconds % 60,
        ).padStart(2, "0")}`,
      );
    }
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();

    const data = new FormData(event.currentTarget);
    const label = String(data.get("label") ?? "").trim();
    const visibleToPlayers = Boolean(data.get("visibleToPlayers"));
    // Only meaningful on a round clock, and the server refuses it on anything
    // else — so a Storyteller who ticked it and then retargeted the timer to a
    // stopwatch sends false rather than a rejected save.
    const autoAdvanceTurn =
      timerMode === "ROUND" && Boolean(data.get("autoAdvanceTurn"));

    if (!label) {
      return;
    }

    let durationSeconds: number | null = null;

    if (needsDuration) {
      durationSeconds = parseDuration(durationText);

      if (durationSeconds === null || durationSeconds <= 0) {
        setDurationError(
          "Enter a duration as seconds (90) or a clock (1:30, 1:05:00).",
        );
        return;
      }

      // The server refuses past a day; caught here rather than as an error
      // banner after Save.
      if (durationSeconds > MAX_TIMER_DURATION_SECONDS) {
        setDurationError("A timer can run for at most 24 hours.");
        return;
      }
    }

    setDurationError(null);

    if (mode.mode === "create") {
      const result = await createTimer({
        input: {
          campaignId,
          label,
          mode: timerMode,
          durationSeconds,
          visibleToPlayers,
          autoAdvanceTurn,
        },
      });
      if (result.data?.createCampaignTimer) {
        onSaved();
        onClose();
      }
      return;
    }

    // Only what this form actually changed. Sending the whole field set from
    // the snapshot taken when the form opened overwrote a change another
    // Storyteller made meanwhile — toggling auto-advance, say — with the stale
    // value this form never touched.
    const item = mode.item;
    const modeChanged = timerMode !== item.mode;
    const durationChanged =
      needsDuration && durationSeconds !== (item.durationSeconds ?? null);
    const result = await updateTimer({
      input: {
        id: item.id,
        ...(label !== item.label ? { label } : {}),
        // Mode and duration travel together when the mode moves: the server
        // needs the incoming duration in the same call to retarget to one.
        ...(modeChanged ? { mode: timerMode, durationSeconds } : {}),
        ...(!modeChanged && durationChanged ? { durationSeconds } : {}),
        ...(visibleToPlayers !== item.visibleToPlayers
          ? { visibleToPlayers }
          : {}),
        ...(autoAdvanceTurn !== (item.autoAdvanceTurn ?? false)
          ? { autoAdvanceTurn }
          : {}),
      },
    });
    if (result.data?.updateCampaignTimer) {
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

      <FormField label="Label" htmlFor="timer-label">
        <Input
          id="timer-label"
          name="label"
          defaultValue={initialTimer?.label ?? ""}
          maxLength={100}
          placeholder="Ritual countdown"
          required
        />
      </FormField>

      <FormField label="Type" htmlFor="timer-mode">
        <Select
          id="timer-mode"
          name="mode"
          value={timerMode}
          onChange={(event) => changeMode(event.target.value as TimerMode)}
        >
          <option value="STOPWATCH">{MODE_LABEL.STOPWATCH}</option>
          <option value="COUNTDOWN">{MODE_LABEL.COUNTDOWN}</option>
          <option value="ROUND" disabled={!roundModeAvailable}>
            {MODE_LABEL.ROUND}
          </option>
        </Select>
        {!roundModeAvailable ? (
          <p className={styles.hint}>
            This campaign already has a round clock — edit that one instead.
          </p>
        ) : null}
      </FormField>

      {needsDuration ? (
        <FormField
          label="Duration"
          htmlFor="timer-duration"
          error={durationError ?? undefined}
        >
          <Input
            id="timer-duration"
            name="duration"
            value={durationText}
            invalid={Boolean(durationError)}
            placeholder="1:30"
            onChange={(event) => {
              setDurationText(event.target.value);
              setDurationError(null);
            }}
          />
          <p className={styles.hint}>
            Seconds (90) or a clock (1:30, 1:05:00).
          </p>
        </FormField>
      ) : null}

      <Checkbox
        name="visibleToPlayers"
        label="Show to players"
        defaultChecked={initialTimer?.visibleToPlayers ?? true}
      />
      <p className={styles.hint}>
        Uncheck to keep this one to yourself — a countdown the table isn&apos;t
        meant to know about yet.
      </p>

      {/* Offered only in ROUND mode, because it is the only mode with a turn
          to advance — and the server refuses it elsewhere rather than storing
          a setting that quietly does nothing. */}
      {timerMode === "ROUND" ? (
        <>
          <Checkbox
            name="autoAdvanceTurn"
            label="Advance the turn at zero"
            defaultChecked={initialTimer?.autoAdvanceTurn ?? false}
          />
          <p className={styles.hint}>
            Off by default. On, reaching zero moves combat to the next
            participant on every screen at the table — a shot clock with teeth
            rather than one that rings and waits.
          </p>
        </>
      ) : null}

      <CancelSaveActions
        onCancel={onClose}
        busy={createState.fetching || updateState.fetching}
      />
    </Form>
  );
}
