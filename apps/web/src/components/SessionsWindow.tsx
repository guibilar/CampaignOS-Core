import { useMemo, useState } from "react";
import { useMutation, useQuery } from "urql";
import {
  Check,
  Globe,
  Lock,
  Pause,
  Pencil,
  Play,
  Plus,
  Square,
  Trash2,
  X,
} from "lucide-react";
import {
  Button,
  EmptyState,
  FormError,
  Icon,
  IconButton,
  RowActions,
  cx,
} from "@campaignos/ui";

import {
  DeleteSessionDocument,
  FinalizeSessionDocument,
  PauseSessionDocument,
  SessionsDocument,
  SetSessionVisibilityDocument,
  StartSessionDocument,
} from "../gql/graphql";
import type { SessionStatus } from "../gql/graphql";
import { useAddEditWindow } from "../hooks/useAddEditWindow";
import { useConfirmDelete } from "../hooks/useConfirmDelete";
import { useCampaignContext } from "../lib/CampaignContext";
import { useLiveRefresh } from "../lib/LiveUpdatesContext";
import { formatGraphQLError } from "../lib/graphqlError";
import {
  playSessionFinalizeSound,
  playSessionPauseSound,
  playSessionStartSound,
} from "../lib/sessionControlSound";
import { formatDate } from "../lib/timestamps";
import { useWindowChromeSync } from "../lib/WindowChromeContext";
import { windowQueryGate } from "./WindowQueryGate";
import { StaleNotice } from "./StaleNotice";
import { SessionFormWindow } from "./SessionFormWindow";
import type { SessionRow } from "./SessionFormWindow";
import { useLatestError } from "../hooks/useLatestError";
import styles from "./SessionsWindow.module.css";

const STATUS_LABELS: Record<SessionStatus, string> = {
  NEW: "NEW",
  IN_PROGRESS: "LIVE",
  PAUSED: "PAUSED",
  FINALIZED: "FINALIZED",
};

function statusBadgeClass(status: SessionStatus): string {
  if (status === "IN_PROGRESS") {
    return styles.statusLive;
  }
  if (status === "FINALIZED") {
    return styles.statusFinalized;
  }
  return "";
}

// A full attendee list joined together overflowed the row and buried the
// recap. Show the first few names, count the rest, and keep the full list
// in a tooltip.
const MAX_VISIBLE_ATTENDEES = 3;

function formatAttendees(names: string[]): string {
  if (names.length === 0) {
    return "No attendees";
  }
  const shown = names.slice(0, MAX_VISIBLE_ATTENDEES).join(", ");
  const hidden = names.length - MAX_VISIBLE_ATTENDEES;
  return hidden > 0 ? `${shown} +${hidden}` : shown;
}

export function SessionsWindow() {
  const { campaignId, isWriter } = useCampaignContext();

  const [{ data: sessionsData, fetching, error }, reexecuteSessions] = useQuery(
    {
      query: SessionsDocument,
      variables: { campaignId },
    },
  );

  const [deleteState, deleteSession] = useMutation(DeleteSessionDocument);
  const [startState, startSession] = useMutation(StartSessionDocument);
  const [pauseState, pauseSession] = useMutation(PauseSessionDocument);
  const [finalizeState, finalizeSession] = useMutation(FinalizeSessionDocument);
  const [visibilityState, setSessionVisibility] = useMutation(
    SetSessionVisibilityDocument,
  );
  const { openAddEditWindow, closeAddEditWindow } = useAddEditWindow({
    idPrefix: "session-form",
    width: 420,
    height: 480,
  });

  const confirmDelete = useConfirmDelete();
  const [confirmingFinalizeId, setConfirmingFinalizeId] = useState<
    string | null
  >(null);
  // Making a private session public publishes its recap and every
  // attendee-only roll to the whole campaign, so it takes a second click like
  // delete and finalize do. Going the other way only narrows the audience and
  // stays one click.
  const [confirmingPublicId, setConfirmingPublicId] = useState<string | null>(
    null,
  );

  const sessions: SessionRow[] = useMemo(
    () =>
      [...(sessionsData?.sessions ?? [])].sort(
        (a, b) => b.sessionNumber - a.sessionNumber,
      ),
    [sessionsData],
  );

  function refetch() {
    reexecuteSessions({ requestPolicy: "network-only" });
  }

  function openCreateWindow() {
    openAddEditWindow<SessionRow>(
      { mode: "create" },
      "Log Session",
      (close) => (
        <SessionFormWindow
          campaignId={campaignId}
          mode={{ mode: "create" }}
          onSaved={refetch}
          onClose={close}
        />
      ),
    );
  }

  function openEditWindow(session: SessionRow) {
    openAddEditWindow<SessionRow>(
      { mode: "edit", item: session },
      `Edit: Session #${session.sessionNumber}`,
      (close) => (
        <SessionFormWindow
          campaignId={campaignId}
          mode={{ mode: "edit", item: session }}
          onSaved={refetch}
          onClose={close}
        />
      ),
    );
  }

  async function handleDelete(id: string) {
    const result = await deleteSession({ id });
    if (result.data?.deleteSession) {
      confirmDelete.cancel();
      closeAddEditWindow(id);
      refetch();
    }
  }

  async function handleStart(id: string) {
    const result = await startSession({ id });
    if (result.data?.startSession) {
      playSessionStartSound();
      refetch();
    }
  }

  async function handlePause(id: string) {
    const result = await pauseSession({ id });
    if (result.data?.pauseSession) {
      playSessionPauseSound();
      refetch();
    }
  }

  async function handleFinalize(id: string) {
    const result = await finalizeSession({ id });
    if (result.data?.finalizeSession) {
      playSessionFinalizeSound();
      setConfirmingFinalizeId(null);
      refetch();
    }
  }

  async function handleToggleVisibility(session: SessionRow) {
    const visibility = session.visibility === "PRIVATE" ? "PUBLIC" : "PRIVATE";
    const result = await setSessionVisibility({ id: session.id, visibility });
    if (result.data?.setSessionVisibility) {
      setConfirmingPublicId(null);
      refetch();
    }
  }

  useLiveRefresh(["SESSION"], refetch);
  useWindowChromeSync(fetching, refetch);

  const actionError = useLatestError(
    startState.error,
    pauseState.error,
    finalizeState.error,
    visibilityState.error,
    deleteState.error,
  );

  // Only the first load blocks (see CountersWindow): a refetch after every
  // write and every live ping would otherwise unmount the list, losing the
  // scroll position and the keyboard focus a reorder handle was holding.
  const gate = windowQueryGate({
    fetching: fetching && !sessionsData,
    error,
    loaded: Boolean(sessionsData),
    noun: "sessions",
  });
  if (gate) {
    return gate;
  }

  return (
    <div className={styles.wrap}>
      <StaleNotice error={error} noun="sessions" onRetry={refetch} />
      <FormError>{formatGraphQLError(actionError)}</FormError>

      <div className={styles.scrollArea}>
        <ul className={styles.list}>
          {sessions.map((session) => {
            const attendeeNames = session.attendees.map(
              (a) => a.user.displayName,
            );
            const isPrivate = session.visibility === "PRIVATE";
            return (
              <li key={session.id} className={styles.row} data-row-actions-host>
                <span className={styles.badge}>#{session.sessionNumber}</span>
                <div className={styles.body}>
                  <div className={styles.meta}>
                    <span className={styles.metaLeft}>
                      <span className={styles.date}>
                        {/* A session date is a calendar date stored at UTC
                            midnight — the slice recovers the calendar date
                            so formatDate renders that day in every
                            timezone, instead of the instant (which is
                            "yesterday" west of UTC). */}
                        {formatDate(session.date.slice(0, 10))}
                      </span>
                      <span
                        className={cx(
                          styles.statusBadge,
                          statusBadgeClass(session.status),
                        )}
                      >
                        {STATUS_LABELS[session.status]}
                      </span>
                      {isWriter && confirmingPublicId === session.id ? (
                        <>
                          <IconButton
                            icon={Check}
                            label={`Confirm making session #${session.sessionNumber} public, with its recap and private rolls`}
                            variant="danger"
                            size={13}
                            onClick={() => handleToggleVisibility(session)}
                          />
                          <IconButton
                            icon={X}
                            label="Keep the session private"
                            variant="ghost"
                            size={13}
                            onClick={() => setConfirmingPublicId(null)}
                          />
                        </>
                      ) : isWriter ? (
                        <IconButton
                          icon={isPrivate ? Lock : Globe}
                          label={
                            isPrivate
                              ? `Make session #${session.sessionNumber} public`
                              : `Make session #${session.sessionNumber} private`
                          }
                          variant="ghost"
                          size={13}
                          onClick={() =>
                            isPrivate
                              ? setConfirmingPublicId(session.id)
                              : handleToggleVisibility(session)
                          }
                        />
                      ) : (
                        <span
                          className={styles.visibilityIndicator}
                          title={
                            isPrivate ? "Private session" : "Public session"
                          }
                        >
                          <Icon
                            icon={isPrivate ? Lock : Globe}
                            size={13}
                            aria-hidden="true"
                          />
                        </span>
                      )}
                    </span>
                    <span
                      className={styles.attendeeList}
                      title={attendeeNames.join(", ")}
                    >
                      {formatAttendees(attendeeNames)}
                    </span>
                  </div>
                  {session.summary ? (
                    <p className={styles.recap}>{session.summary}</p>
                  ) : null}
                </div>
                {isWriter ? (
                  <RowActions pinned={confirmDelete.isConfirming(session.id)}>
                    {confirmDelete.isConfirming(session.id) ? (
                      <>
                        <IconButton
                          icon={Check}
                          label={`Confirm delete of session #${session.sessionNumber}`}
                          variant="danger"
                          disabled={deleteState.fetching}
                          onClick={() => handleDelete(session.id)}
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
                        {session.status === "NEW" ||
                        session.status === "PAUSED" ? (
                          <IconButton
                            icon={Play}
                            label={`Start session #${session.sessionNumber}`}
                            disabled={startState.fetching}
                            onClick={() => handleStart(session.id)}
                          />
                        ) : null}
                        {session.status === "IN_PROGRESS" ? (
                          <IconButton
                            icon={Pause}
                            label={`Pause session #${session.sessionNumber}`}
                            disabled={pauseState.fetching}
                            onClick={() => handlePause(session.id)}
                          />
                        ) : null}
                        {/* Any session not already finalized can be — the
                            domain refuses only a second finalize. Offering it
                            on IN_PROGRESS alone meant a NEW or PAUSED session
                            had to be started first, which plays the start
                            sound and briefly makes it everyone's roll target. */}
                        {session.status !== "FINALIZED" ? (
                          confirmingFinalizeId === session.id ? (
                            <>
                              <IconButton
                                icon={Check}
                                label={`Confirm finalize of session #${session.sessionNumber}`}
                                variant="danger"
                                disabled={finalizeState.fetching}
                                onClick={() => handleFinalize(session.id)}
                              />
                              <IconButton
                                icon={X}
                                label="Cancel finalize"
                                variant="ghost"
                                onClick={() => setConfirmingFinalizeId(null)}
                              />
                            </>
                          ) : (
                            <IconButton
                              icon={Square}
                              label={`Finalize session #${session.sessionNumber}`}
                              onClick={() =>
                                setConfirmingFinalizeId(session.id)
                              }
                            />
                          )
                        ) : null}
                        <IconButton
                          icon={Pencil}
                          label={`Edit session #${session.sessionNumber}`}
                          onClick={() => openEditWindow(session)}
                        />
                        <IconButton
                          icon={Trash2}
                          label={`Delete session #${session.sessionNumber}`}
                          onClick={() => confirmDelete.arm(session.id)}
                        />
                      </>
                    )}
                  </RowActions>
                ) : null}
              </li>
            );
          })}
          {sessions.length === 0 ? (
            <li>
              <EmptyState>No sessions logged yet.</EmptyState>
            </li>
          ) : null}
        </ul>
      </div>

      {isWriter ? (
        <Button type="button" onClick={openCreateWindow}>
          <Icon icon={Plus} size={15} aria-hidden="true" />
          Log session
        </Button>
      ) : null}
    </div>
  );
}
