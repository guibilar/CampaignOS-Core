import type { FormEvent } from "react";
import { useRef, useState } from "react";
import { useMutation, useQuery } from "urql";
import { MAX_SESSION_SUMMARY_LENGTH } from "@campaignos/domain";
import {
  CancelSaveActions,
  Checkbox,
  Form,
  FormError,
  FormField,
  Input,
  Textarea,
} from "@campaignos/ui";

import {
  AttachSessionAttendeeDocument,
  CampaignDocument,
  CreateSessionDocument,
  DetachSessionAttendeeDocument,
  UpdateSessionDocument,
} from "../gql/graphql";
import type { SessionStatus, SessionVisibility } from "../gql/graphql";
import type { AddEditMode } from "../hooks/useAddEditWindow";
import { changedFields } from "../lib/changedFields";
import { formatGraphQLError } from "../lib/graphqlError";
import {
  useWindowChromeSync,
  useWindowUnsavedChanges,
} from "../lib/WindowChromeContext";
import styles from "./SessionFormWindow.module.css";

export interface Attendee {
  userId: string;
  user: { id: string; displayName: string };
}

export interface SessionRow {
  id: string;
  sessionNumber: number;
  date: string;
  summary?: string | null;
  status: SessionStatus;
  visibility: SessionVisibility;
  attendees: Attendee[];
}

export interface SessionFormWindowProps {
  campaignId: string;
  mode: AddEditMode<SessionRow>;
  onSaved: () => void;
  onClose: () => void;
}

// Not display formatting: a type="date" input's value must be the
// machine yyyy-mm-dd shape, never a locale rendering.
function toDateInputValue(isoDate: string): string {
  return isoDate.slice(0, 10);
}

// The Add/Edit form content for a single session window — opened via
// useAddEditWindow instead of nesting a Modal inside SessionsWindow (KAN-109,
// following the pattern proven on Notes in KAN-107).
export function SessionFormWindow({
  campaignId,
  mode,
  onSaved,
  onClose,
}: SessionFormWindowProps) {
  const [{ data: campaignData }] = useQuery({
    query: CampaignDocument,
    variables: { id: campaignId },
  });
  const [createState, createSession] = useMutation(CreateSessionDocument);
  const [updateState, updateSession] = useMutation(UpdateSessionDocument);

  // The attendee attaches/detaches belong to the same save: Save stays
  // disabled and the window blocked until they land, or a second click
  // re-issued the same attaches.
  const [syncing, setSyncing] = useState(false);
  const busy = createState.fetching || updateState.fetching || syncing;

  // Forms have nothing to "refresh" — only the blocking loading state
  // applies while a save is in flight.
  useWindowChromeSync(busy);

  // Any edit since the window opened, so Escape, the X, a minimize or a
  // shell swap ask before throwing the draft away.
  const [edited, setEdited] = useState(false);
  useWindowUnsavedChanges(edited);
  const [, attachSessionAttendee] = useMutation(AttachSessionAttendeeDocument);
  const [, detachSessionAttendee] = useMutation(DetachSessionAttendeeDocument);

  const initialSession = mode.mode === "edit" ? mode.item : null;
  const [selectedAttendeeIds, setSelectedAttendeeIds] = useState<string[]>(
    initialSession?.attendees.map((a) => a.userId) ?? [],
  );
  // What the server holds, as far as this form knows — the same retry
  // bookkeeping as EventFormWindow's participants: a partly failed sync
  // keeps the form open, the retry diffs against what landed, and a session
  // the first attempt created is updated rather than created again.
  const savedAttendeeIdsRef = useRef<string[]>(
    initialSession?.attendees.map((a) => a.userId) ?? [],
  );
  const [createdSessionId, setCreatedSessionId] = useState<string | null>(null);
  // What this form last knew the server held, normalized as handleSubmit
  // reads the inputs — the baseline an update is diffed against.
  const savedFieldsRef = useRef<{
    date: string;
    summary: string | null;
  } | null>(
    initialSession
      ? {
          date: toDateInputValue(initialSession.date),
          summary: initialSession.summary?.trim() || null,
        }
      : null,
  );
  const [syncError, setSyncError] = useState<string | null>(null);

  const members = campaignData?.campaign?.members ?? [];

  function toggleAttendee(userId: string) {
    setEdited(true);
    setSelectedAttendeeIds((current) =>
      current.includes(userId)
        ? current.filter((id) => id !== userId)
        : [...current, userId],
    );
  }

  /** True when every attach and detach landed. */
  async function syncAttendees(sessionId: string): Promise<boolean> {
    const previousIds = savedAttendeeIdsRef.current;
    const added = selectedAttendeeIds.filter((id) => !previousIds.includes(id));
    const removed = previousIds.filter(
      (id) => !selectedAttendeeIds.includes(id),
    );

    const [addResults, removeResults] = await Promise.all([
      Promise.all(
        added.map((userId) => attachSessionAttendee({ sessionId, userId })),
      ),
      Promise.all(
        removed.map((userId) => detachSessionAttendee({ sessionId, userId })),
      ),
    ]);

    const failedAdds = added.filter((_, i) => addResults[i]?.error);
    const failedRemoves = removed.filter((_, i) => removeResults[i]?.error);
    savedAttendeeIdsRef.current = [
      ...previousIds.filter(
        (id) => !removed.includes(id) || failedRemoves.includes(id),
      ),
      ...added.filter((id) => !failedAdds.includes(id)),
    ];

    return failedAdds.length === 0 && failedRemoves.length === 0;
  }

  /**
   * Finishes a save once the session itself is written. A failed attendee
   * change used to be dropped while the form closed as though it had saved.
   */
  async function finishSave(sessionId: string) {
    setSyncing(true);
    let synced: boolean;
    try {
      synced = await syncAttendees(sessionId);
    } finally {
      setSyncing(false);
    }
    if (synced) {
      onSaved();
      onClose();
      return;
    }
    // The session did save, so the list behind this form should show it.
    onSaved();
    setSyncError("Couldn't update attendees.");
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) {
      return;
    }
    setSyncError(null);

    const form = event.currentTarget;
    const data = new FormData(form);
    const date = String(data.get("date") ?? "").trim();
    const summary = String(data.get("summary") ?? "").trim();

    if (!date) {
      return;
    }

    const existingId = mode.mode === "edit" ? mode.item.id : createdSessionId;

    if (existingId === null) {
      const result = await createSession({
        input: { campaignId, date, summary: summary || null },
      });
      if (result.data?.createSession) {
        savedFieldsRef.current = { date, summary: summary || null };
        setCreatedSessionId(result.data.createSession.id);
        await finishSave(result.data.createSession.id);
      }
    } else {
      const fields = { date, summary: summary || null };
      // Only what this user changed: sending the whole form overwrote a recap
      // someone else saved while it was open.
      const result = await updateSession({
        input: {
          id: existingId,
          ...changedFields(savedFieldsRef.current, fields),
        },
      });
      if (result.data?.updateSession) {
        savedFieldsRef.current = fields;
        await finishSave(existingId);
      }
    }
  }

  const formError =
    syncError ??
    formatGraphQLError(
      mode.mode === "create" && createdSessionId === null
        ? createState.error
        : updateState.error,
    );

  return (
    <Form onSubmit={handleSubmit} onChange={() => setEdited(true)}>
      <FormError>{formError}</FormError>
      <FormField label="Date" htmlFor="session-date">
        <Input
          id="session-date"
          name="date"
          type="date"
          defaultValue={
            initialSession ? toDateInputValue(initialSession.date) : ""
          }
          required
        />
      </FormField>
      <FormField label="Recap" htmlFor="session-summary">
        <Textarea
          id="session-summary"
          name="summary"
          defaultValue={initialSession?.summary ?? ""}
          maxLength={MAX_SESSION_SUMMARY_LENGTH}
          rows={4}
        />
      </FormField>
      <FormField label="Attendees" htmlFor="session-attendees">
        <div className={styles.attendeeChecks} id="session-attendees">
          {members.map((member) => (
            <Checkbox
              key={member.userId}
              label={member.user.displayName}
              checked={selectedAttendeeIds.includes(member.userId)}
              onChange={() => toggleAttendee(member.userId)}
            />
          ))}
        </div>
      </FormField>
      <CancelSaveActions onCancel={onClose} busy={busy} />
    </Form>
  );
}
