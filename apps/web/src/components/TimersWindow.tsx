import { useMutation, useQuery } from "urql";
import {
  Check,
  ChevronsRight,
  EyeOff,
  Pause,
  Pencil,
  Play,
  Plus,
  RotateCcw,
  Trash2,
  X,
} from "lucide-react";
import {
  Badge,
  Button,
  EmptyState,
  FormError,
  Icon,
  IconButton,
  OverflowMenu,
  OverflowMenuItem,
  RowActions,
  VisuallyHidden,
  cx,
  Meter,
} from "@campaignos/ui";

import {
  AdvanceCampaignTimerRoundDocument,
  CampaignDocument,
  DeleteCampaignTimerDocument,
  PauseCampaignTimerDocument,
  ResetCampaignTimerDocument,
  StartCampaignTimerDocument,
} from "../gql/graphql";
import { useAddEditWindow } from "../hooks/useAddEditWindow";
import { useCampaignContext } from "../lib/CampaignContext";
import { useCampaignTimers } from "../hooks/useCampaignTimers";
import { useCoarsePointer } from "../hooks/useCoarsePointer";
import { useConfirmDelete } from "../hooks/useConfirmDelete";
import type { CampaignTimerView } from "../lib/campaignTimers";
import {
  displaySecondsAt,
  findRoundTimer,
  progressAt,
  urgencyAt,
  meterBandFor,
} from "../lib/campaignTimers";
import { describeDuration, formatDuration } from "../lib/duration";
import { formatGraphQLError } from "../lib/graphqlError";
import {
  playTimerPauseSound,
  playTimerResetSound,
  playTimerStartSound,
  unlockTimerCompleteAudio,
} from "../lib/timerSound";
import { useWindowChromeSync } from "../lib/WindowChromeContext";
import { windowQueryGate } from "./WindowQueryGate";
import { StaleNotice } from "./StaleNotice";
import { TimerFormWindow } from "./TimerFormWindow";
import type { TimerRow } from "./TimerFormWindow";
import { useLatestError } from "../hooks/useLatestError";
import styles from "./TimersWindow.module.css";

const MODE_LABEL = {
  STOPWATCH: "Stopwatch",
  COUNTDOWN: "Countdown",
  ROUND: "Round clock",
} as const;

function toRow(timer: CampaignTimerView): TimerRow {
  return {
    id: timer.id,
    label: timer.label,
    mode: timer.mode,
    durationSeconds: timer.durationSeconds,
    visibleToPlayers: timer.visibleToPlayers,
    // Without it the edit form's checkbox always starts unchecked, and the
    // save sends `false` — renaming a shot clock switched auto-advance off.
    autoAdvanceTurn: timer.autoAdvanceTurn,
  };
}

export function TimersWindow() {
  const { campaignId, isWriter, isScenario } = useCampaignContext();
  const { timers, serverNowMs, fetching, error, loaded, refetch } =
    useCampaignTimers(campaignId);

  const [startState, startTimer] = useMutation(StartCampaignTimerDocument);
  const [pauseState, pauseTimer] = useMutation(PauseCampaignTimerDocument);
  const [resetState, resetTimer] = useMutation(ResetCampaignTimerDocument);
  const [advanceState, advanceRound] = useMutation(
    AdvanceCampaignTimerRoundDocument,
  );
  const [deleteState, deleteTimer] = useMutation(DeleteCampaignTimerDocument);

  const { openAddEditWindow, closeAddEditWindow } = useAddEditWindow({
    idPrefix: "timer-form",
    width: 420,
    // Tall enough for the worst case — label, type, the round-clock-taken
    // hint, duration and its hint, the visibility checkbox and its hint, and
    // the action row. At 480 the Save button was clipped below the fold.
    height: 580,
  });

  const confirmDelete = useConfirmDelete();
  // A ROUND timer's row carries five 44px buttons — 236px of a 343px row —
  // and a "Round N" badge beside them. That left the label 30px, rendering
  // as "Ro…": a row that cannot say which timer it is. The other modes carry
  // four, at 188px.
  const isCoarsePointer = useCoarsePointer();

  // The campaign's default turn length, which TimerFormWindow seeds a new
  // round clock from. The desktop shell already runs this exact query with
  // these exact variables, and urql dedupes on the request key, so this
  // costs no extra request — see useCampaignRole's own note.
  //
  // Passed to the create form only. `changeMode` seeds on a transition *into*
  // ROUND, and an existing round clock opens already in ROUND mode, so the
  // branch could never fire on the edit form anyway — leaving the prop off it
  // makes the schema's "only a default: it pre-fills a new ROUND timer and
  // never retargets an existing one" true by construction rather than by
  // reasoning about a state machine.
  const [{ data: campaignData }] = useQuery({
    query: CampaignDocument,
    variables: { id: campaignId },
  });
  const defaultTurnSeconds = campaignData?.campaign?.combatTurnSeconds ?? 0;

  const hasRoundTimer = findRoundTimer(timers) !== null;

  function openCreateWindow() {
    openAddEditWindow<TimerRow>({ mode: "create" }, "New Timer", (close) => (
      <TimerFormWindow
        campaignId={campaignId}
        mode={{ mode: "create" }}
        defaultTurnSeconds={defaultTurnSeconds}
        hasRoundTimer={hasRoundTimer}
        onSaved={refetch}
        onClose={close}
      />
    ));
  }

  function openEditWindow(timer: CampaignTimerView) {
    const item = toRow(timer);
    openAddEditWindow<TimerRow>(
      { mode: "edit", item },
      `Edit: ${timer.label}`,
      (close) => (
        <TimerFormWindow
          campaignId={campaignId}
          mode={{ mode: "edit", item }}
          hasRoundTimer={hasRoundTimer}
          onSaved={refetch}
          onClose={close}
        />
      ),
    );
  }

  async function handleDelete(id: string) {
    const result = await deleteTimer({ id });
    if (result.data?.deleteCampaignTimer) {
      confirmDelete.cancel();
      closeAddEditWindow(id);
    }
  }

  // No refetch after a mutation, unlike CountersWindow: every timer mutation
  // publishes on campaignTimerChanged, and this client is subscribed, so the
  // new state arrives on its own. Refetching would just race it.
  useWindowChromeSync(fetching, refetch);
  const mutationError = useLatestError(
    startState.error,
    pauseState.error,
    resetState.error,
    advanceState.error,
    deleteState.error,
  );

  const gate = windowQueryGate({
    fetching: fetching && timers.length === 0,
    error,
    loaded,
    noun: "timers",
  });
  if (gate) {
    return gate;
  }

  const busy =
    startState.fetching ||
    pauseState.fetching ||
    resetState.fetching ||
    advanceState.fetching;

  return (
    <div className={styles.wrap}>
      <StaleNotice error={error} noun="timers" onRetry={refetch} />
      <FormError>{formatGraphQLError(mutationError)}</FormError>

      <div className={styles.scrollArea}>
        <ul className={styles.list}>
          {timers.map((timer) => {
            const running = timer.state === "RUNNING";
            const urgency = urgencyAt(timer, serverNowMs);
            const progress = progressAt(timer, serverNowMs);
            const seconds = displaySecondsAt(timer, serverNowMs);

            return (
              <li key={timer.id} className={styles.row} data-row-actions-host>
                <div className={styles.head}>
                  <span className={styles.label}>{timer.label}</span>
                  {timer.mode === "ROUND" ? (
                    <Badge variant="accent" size="sm">
                      Round {timer.roundNumber}
                    </Badge>
                  ) : null}
                  {!timer.visibleToPlayers ? (
                    <span
                      className={styles.hiddenMark}
                      title="Hidden from players"
                    >
                      <Icon icon={EyeOff} size={13} aria-hidden="true" />
                      <VisuallyHidden>Hidden from players</VisuallyHidden>
                    </span>
                  ) : null}

                  {isWriter ? (
                    <RowActions pinned={confirmDelete.isConfirming(timer.id)}>
                      {confirmDelete.isConfirming(timer.id) ? (
                        <>
                          <IconButton
                            icon={Check}
                            label={`Confirm delete of ${timer.label}`}
                            variant="danger"
                            disabled={deleteState.fetching}
                            onClick={() => handleDelete(timer.id)}
                          />
                          <IconButton
                            icon={X}
                            label="Cancel delete"
                            variant="ghost"
                            onClick={() => confirmDelete.cancel()}
                          />
                        </>
                      ) : (
                        <>
                          <IconButton
                            icon={running ? Pause : Play}
                            label={
                              running
                                ? `Pause ${timer.label}`
                                : `Start ${timer.label}`
                            }
                            disabled={busy}
                            onClick={() => {
                              // Also the moment to unlock the completion
                              // chime: it fires later off the tick, outside
                              // any user gesture, so it must be armed from a
                              // real click — see timerSound.ts.
                              unlockTimerCompleteAudio();
                              if (running) {
                                playTimerPauseSound();
                                pauseTimer({ id: timer.id });
                              } else {
                                playTimerStartSound();
                                startTimer({ id: timer.id });
                              }
                            }}
                          />
                          {timer.mode === "ROUND" ? (
                            <IconButton
                              icon={ChevronsRight}
                              label={`Next round on ${timer.label}`}
                              disabled={busy}
                              onClick={() => {
                                // No sound of its own, but the most-pressed
                                // timer button — best unlock coverage for
                                // the async completion chime.
                                unlockTimerCompleteAudio();
                                // The round it moves TO, not "one more": two
                                // Storytellers (or a double click) pressing
                                // together both name the same next round, so
                                // the table advances once rather than twice.
                                advanceRound({
                                  id: timer.id,
                                  round: timer.roundNumber + 1,
                                });
                              }}
                            />
                          ) : null}
                          {/* Start/pause stays out, and so does next-round —
                              that one is pressed every round of a fight, which
                              is the whole reason a ROUND timer exists. Reset,
                              edit and delete are the once-a-session half, so
                              they are what collapses. */}
                          {isCoarsePointer ? (
                            <OverflowMenu
                              label={`More actions for ${timer.label}`}
                            >
                              {(close) => (
                                <>
                                  <OverflowMenuItem
                                    icon={RotateCcw}
                                    disabled={busy}
                                    onClick={() => {
                                      close();
                                      unlockTimerCompleteAudio();
                                      playTimerResetSound();
                                      resetTimer({ id: timer.id });
                                    }}
                                  >
                                    Reset
                                  </OverflowMenuItem>
                                  <OverflowMenuItem
                                    icon={Pencil}
                                    onClick={() => {
                                      close();
                                      openEditWindow(timer);
                                    }}
                                  >
                                    Edit
                                  </OverflowMenuItem>
                                  <OverflowMenuItem
                                    icon={Trash2}
                                    onClick={() => {
                                      close();
                                      confirmDelete.arm(timer.id);
                                    }}
                                  >
                                    Delete
                                  </OverflowMenuItem>
                                </>
                              )}
                            </OverflowMenu>
                          ) : (
                            <>
                              <IconButton
                                icon={RotateCcw}
                                label={`Reset ${timer.label}`}
                                disabled={busy}
                                onClick={() => {
                                  unlockTimerCompleteAudio();
                                  playTimerResetSound();
                                  resetTimer({ id: timer.id });
                                }}
                              />
                              <IconButton
                                icon={Pencil}
                                label={`Edit ${timer.label}`}
                                onClick={() => openEditWindow(timer)}
                              />
                              <IconButton
                                icon={Trash2}
                                label={`Delete ${timer.label}`}
                                onClick={() => confirmDelete.arm(timer.id)}
                              />
                            </>
                          )}
                        </>
                      )}
                    </RowActions>
                  ) : null}
                </div>

                <div className={styles.readoutRow}>
                  <span
                    className={cx(styles.readout, styles[urgency])}
                    aria-label={`${timer.label}: ${describeDuration(seconds)}${
                      running ? "" : ", stopped"
                    }`}
                  >
                    {formatDuration(seconds)}
                  </span>
                  <span className={styles.meta}>
                    {MODE_LABEL[timer.mode]}
                    {running ? null : (
                      <>
                        {" · "}
                        {timer.state === "IDLE" ? "Not started" : "Paused"}
                      </>
                    )}
                  </span>
                </div>

                {progress !== null ? (
                  <Meter
                    className={styles.track}
                    fraction={progress}
                    band={meterBandFor(urgency)}
                    // "How far through" rather than "how much of" — a
                    // countdown is a progressbar, unlike the combat HP bar
                    // this shares a ramp with.
                    role="progressbar"
                    label={`${timer.label} progress`}
                  />
                ) : null}
              </li>
            );
          })}
          {timers.length === 0 ? (
            <li>
              <EmptyState>No timers yet.</EmptyState>
            </li>
          ) : null}
        </ul>
      </div>

      {/* Creating a timer is refused in a scenario (a clock times a live
          table), so the button would only ever fail there. Timers carried in
          from the source campaign can still be edited and deleted. */}
      {isWriter && !isScenario ? (
        <Button type="button" onClick={openCreateWindow}>
          <Icon icon={Plus} size={15} aria-hidden="true" />
          New timer
        </Button>
      ) : null}
    </div>
  );
}
