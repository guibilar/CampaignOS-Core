import { useCallback, useEffect } from "react";
import { useMutation, useQuery } from "urql";
import { Check, Minus, Pencil, Plus, Trash2, X } from "lucide-react";
import {
  Button,
  EmptyState,
  FormError,
  Icon,
  IconButton,
  OverflowMenu,
  OverflowMenuItem,
  RowActions,
  cx,
} from "@campaignos/ui";

import {
  AdvanceCounterDocument,
  CountersDocument,
  DeleteCounterDocument,
  RegressCounterDocument,
  SetCounterProgressDocument,
} from "../gql/graphql";
import { useAddEditWindow } from "../hooks/useAddEditWindow";
import { useCampaignContext } from "../lib/CampaignContext";
import { useLiveRefresh } from "../lib/LiveUpdatesContext";
import { useCoarsePointer } from "../hooks/useCoarsePointer";
import { useConfirmDelete } from "../hooks/useConfirmDelete";
import { progressForSegmentClick } from "../lib/counters";
import { formatGraphQLError } from "../lib/graphqlError";
import { useWindowChromeSync } from "../lib/WindowChromeContext";
import { windowQueryGate } from "./WindowQueryGate";
import { StaleNotice } from "./StaleNotice";
import { CounterFormWindow } from "./CounterFormWindow";
import type { CounterRow } from "./CounterFormWindow";
import { useLatestError } from "../hooks/useLatestError";
import styles from "./CountersWindow.module.css";

function segmentLabel(
  counterName: string,
  index: number,
  stepCount: number,
  description: string | null | undefined,
): string {
  const base = `${counterName}: step ${index} of ${stepCount}`;
  return description ? `${base} — ${description}` : base;
}

export function CountersWindow() {
  const { campaignId, isWriter } = useCampaignContext();

  const [{ data, fetching, error }, reexecuteCounters] = useQuery({
    query: CountersDocument,
    variables: { campaignId },
  });

  const [deleteState, deleteCounter] = useMutation(DeleteCounterDocument);
  const [advanceState, advanceCounter] = useMutation(AdvanceCounterDocument);
  const [regressState, regressCounter] = useMutation(RegressCounterDocument);
  const [progressState, setCounterProgress] = useMutation(
    SetCounterProgressDocument,
  );
  const { openAddEditWindow, closeAddEditWindow } = useAddEditWindow({
    idPrefix: "counter-form",
    width: 420,
    height: 620,
  });

  const confirmDelete = useConfirmDelete();
  // Four 44px buttons take 188px of a 343px row — 55% of it, permanently,
  // since there is no hover to hide them behind. That left the counter's
  // name 118px and clipping, which is the one thing that tells two clocks
  // apart. Collapsing the rare half of the row returns 56px to it.
  const isCoarsePointer = useCoarsePointer();

  const counters = data?.counters ?? [];

  const refetch = useCallback(() => {
    reexecuteCounters({ requestPolicy: "network-only" });
  }, [reexecuteCounters]);

  // A clock the Storyteller ticks now moves on every screen as it happens.
  //
  // This is what KAN-278 declined to build, and the reason it is here is that
  // the price changed rather than the judgement: the objection was a pub/sub
  // channel, a codec, a per-subscriber visibility filter and one more of the
  // browser's six connections per origin — for counters alone. The shared
  // `campaignDataChanged` stream pays all four once, for every window, so a
  // counter's share of it is this line.
  useLiveRefresh(["COUNTER"], refetch);

  /**
   * And a refetch when the window is looked at, kept as the floor under the
   * stream rather than as the mechanism. A tab that was asleep, a connection
   * that dropped and has not yet re-opened, a member whose stream the server
   * closed — in all three the window is stale and nothing is going to tell it
   * so. Looking at it is the cheapest signal there is that someone cares
   * whether it is right.
   */
  useEffect(() => {
    function onVisible() {
      if (document.visibilityState === "visible") {
        refetch();
      }
    }

    window.addEventListener("focus", refetch);
    document.addEventListener("visibilitychange", onVisible);

    return () => {
      window.removeEventListener("focus", refetch);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [refetch]);

  function openCreateWindow() {
    openAddEditWindow<CounterRow>(
      { mode: "create" },
      "New Counter",
      (close) => (
        <CounterFormWindow
          campaignId={campaignId}
          mode={{ mode: "create" }}
          onSaved={refetch}
          onClose={close}
        />
      ),
    );
  }

  function openEditWindow(counter: CounterRow) {
    openAddEditWindow<CounterRow>(
      { mode: "edit", item: counter },
      `Edit: ${counter.name}`,
      (close) => (
        <CounterFormWindow
          campaignId={campaignId}
          mode={{ mode: "edit", item: counter }}
          onSaved={refetch}
          onClose={close}
        />
      ),
    );
  }

  async function handleDelete(id: string) {
    const result = await deleteCounter({ id });
    if (result.data?.deleteCounter) {
      confirmDelete.cancel();
      closeAddEditWindow(id);
      refetch();
    }
  }

  async function handleSegmentClick(counter: CounterRow, segmentIndex: number) {
    const filled = progressForSegmentClick(segmentIndex, counter.filled);
    const result = await setCounterProgress({ id: counter.id, filled });
    if (result.data?.setCounterProgress) {
      refetch();
    }
  }

  async function handleAdvance(id: string) {
    const result = await advanceCounter({ id });
    if (result.data?.advanceCounter) {
      refetch();
    }
  }

  async function handleRegress(id: string) {
    const result = await regressCounter({ id });
    if (result.data?.regressCounter) {
      refetch();
    }
  }

  useWindowChromeSync(fetching, refetch);

  const mutationError = useLatestError(
    deleteState.error,
    advanceState.error,
    regressState.error,
    progressState.error,
  );

  // Only the first load blocks. Every tick fires a network-only refetch, and
  // swapping the list out for "Loading counters…" unmounts the scroll area:
  // the window came back scrolled to the top — on mobile, the whole screen
  // did — so ticking a clock twice in a row meant hunting for it again in a
  // long list. Once there is data in hand, a refetch is reported through the
  // window chrome's loading indicator instead, and the rows stay put.
  const gate = windowQueryGate({
    fetching: fetching && !data,
    error,
    loaded: Boolean(data),
    noun: "counters",
  });
  if (gate) {
    return gate;
  }

  const ticking =
    advanceState.fetching || regressState.fetching || progressState.fetching;
  // A segment click is computed from the counter's CURRENT fill (it toggles
  // the last filled segment off), so it also waits for the re-read after a
  // tick: between the mutation landing and the refetch, `counter.filled` is
  // one step stale and a second click would compute against it. +/- are
  // relative on the server and need no such wait.
  const segmentsBusy = ticking || fetching;

  return (
    <div className={styles.wrap}>
      <StaleNotice error={error} noun="counters" onRetry={refetch} />
      <FormError>{formatGraphQLError(mutationError)}</FormError>

      <div className={styles.scrollArea}>
        <ul className={styles.list}>
          {counters.map((counter) => {
            // The consequence of the step just ticked, and the one the next
            // tick will trigger — the two lines a Storyteller actually reads
            // while pacing a scene.
            const nextStep = counter.steps[counter.filled];
            return (
              <li key={counter.id} className={styles.row} data-row-actions-host>
                <div className={styles.head}>
                  <span className={styles.name}>{counter.name}</span>
                  <span className={styles.count}>
                    {counter.filled}/{counter.stepCount}
                  </span>
                  {isWriter ? (
                    <RowActions pinned={confirmDelete.isConfirming(counter.id)}>
                      {confirmDelete.isConfirming(counter.id) ? (
                        <>
                          <IconButton
                            icon={Check}
                            label={`Confirm delete of ${counter.name}`}
                            variant="danger"
                            disabled={deleteState.fetching}
                            onClick={() => handleDelete(counter.id)}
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
                            icon={Minus}
                            label={`Tick ${counter.name} back one step`}
                            disabled={ticking || counter.filled === 0}
                            onClick={() => handleRegress(counter.id)}
                          />
                          <IconButton
                            icon={Plus}
                            label={`Tick ${counter.name} on one step`}
                            disabled={ticking || counter.isComplete}
                            onClick={() => handleAdvance(counter.id)}
                          />
                          {/* Only edit and delete collapse. Tick-on and
                              tick-back are what a clock is for during play —
                              burying the frequent pair behind a menu to save
                              room would cost more than the room is worth. */}
                          {isCoarsePointer ? (
                            <OverflowMenu
                              label={`More actions for ${counter.name}`}
                            >
                              {(close) => (
                                <>
                                  <OverflowMenuItem
                                    icon={Pencil}
                                    onClick={() => {
                                      close();
                                      openEditWindow(counter);
                                    }}
                                  >
                                    Edit
                                  </OverflowMenuItem>
                                  <OverflowMenuItem
                                    icon={Trash2}
                                    onClick={() => {
                                      close();
                                      confirmDelete.arm(counter.id);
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
                                icon={Pencil}
                                label={`Edit ${counter.name}`}
                                onClick={() => openEditWindow(counter)}
                              />
                              <IconButton
                                icon={Trash2}
                                label={`Delete ${counter.name}`}
                                onClick={() => confirmDelete.arm(counter.id)}
                              />
                            </>
                          )}
                        </>
                      )}
                    </RowActions>
                  ) : null}
                </div>

                <div
                  className={styles.track}
                  role="group"
                  aria-label={`${counter.name} progress`}
                >
                  {counter.steps.map((step) => {
                    const isFilled = step.index <= counter.filled;
                    return (
                      <button
                        key={step.index}
                        type="button"
                        className={cx(
                          styles.segment,
                          isFilled && styles.segmentFilled,
                          step.description && styles.segmentMarked,
                        )}
                        aria-pressed={isFilled}
                        aria-label={segmentLabel(
                          counter.name,
                          step.index,
                          counter.stepCount,
                          step.description,
                        )}
                        title={step.description ?? undefined}
                        disabled={!isWriter || segmentsBusy}
                        onClick={() => handleSegmentClick(counter, step.index)}
                      />
                    );
                  })}
                </div>

                {counter.description ? (
                  <p className={styles.description}>{counter.description}</p>
                ) : null}
                {counter.currentStepDescription ? (
                  <p className={styles.consequence}>
                    <span className={styles.consequenceTag}>Now</span>
                    {counter.currentStepDescription}
                  </p>
                ) : null}
                {nextStep?.description ? (
                  <p className={cx(styles.consequence, styles.consequenceNext)}>
                    <span className={styles.consequenceTag}>Next</span>
                    {nextStep.description}
                  </p>
                ) : null}
              </li>
            );
          })}
          {counters.length === 0 ? (
            <li>
              <EmptyState>No counters yet.</EmptyState>
            </li>
          ) : null}
        </ul>
      </div>

      {isWriter ? (
        <Button type="button" onClick={openCreateWindow}>
          <Icon icon={Plus} size={15} aria-hidden="true" />
          New counter
        </Button>
      ) : null}
    </div>
  );
}
