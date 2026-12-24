import type { FormEvent } from "react";
import { useRef, useState } from "react";
import { useMutation, useQuery } from "urql";
import { MAX_EVENT_PARTICIPANTS } from "@campaignos/domain";
import {
  CancelSaveActions,
  Checkbox,
  Combobox,
  Form,
  FormError,
  FormField,
  Input,
  Select,
  Textarea,
} from "@campaignos/ui";
import type { ComboboxOption } from "@campaignos/ui";

import {
  AttachParticipantDocument,
  CreateEventDocument,
  DetachParticipantDocument,
  SessionsDocument,
  UpdateEventDocument,
} from "../gql/graphql";
import { useAllEntities } from "../hooks/useAllEntities";
import type { EventVisibility } from "../gql/graphql";
import type { AddEditMode } from "../hooks/useAddEditWindow";
import { changedFields } from "../lib/changedFields";
import { formatGraphQLError } from "../lib/graphqlError";
import { formatDate } from "../lib/timestamps";
import {
  useWindowChromeSync,
  useWindowUnsavedChanges,
} from "../lib/WindowChromeContext";
import styles from "./EventFormWindow.module.css";

export interface Participant {
  id: string;
  name: string;
}

// Ordered widest-audience-first, matching the entity form's list, so the
// default sits at the top rather than somewhere in the middle.
const VISIBILITY_LABELS: Array<[EventVisibility, string]> = [
  ["PUBLIC", "Public — the whole campaign"],
  ["STORYTELLER", "Storyteller only"],
];

// Mirrors packages/domain/src/event/Event.ts (title/occurredAt 255,
// description 1000), which does not export them: a longer value only
// surfaced as a server error after Save.
const MAX_EVENT_TITLE_LENGTH = 255;
const MAX_EVENT_DESCRIPTION_LENGTH = 1000;
const MAX_EVENT_OCCURRED_AT_LENGTH = 255;

export interface EventRow {
  id: string;
  title: string;
  description?: string | null;
  occurredAt: string;
  visibility: EventVisibility;
  sessionId?: string | null;
  session?: { id: string; sessionNumber: number } | null;
  participants: Participant[];
}

interface EventFields extends Record<string, unknown> {
  title: string;
  description: string | null;
  occurredAt: string;
  sessionId: string | null;
  visibility: EventVisibility;
}

// Normalized the way handleSubmit reads the form, so an untouched field
// compares equal to what the form was opened with.
function eventFields(event: EventRow): EventFields {
  return {
    title: event.title.trim(),
    description: event.description?.trim() || null,
    occurredAt: event.occurredAt.trim(),
    sessionId: event.sessionId || null,
    visibility: event.visibility,
  };
}

export interface EventFormWindowProps {
  campaignId: string;
  mode: AddEditMode<EventRow>;
  onSaved: () => void;
  onClose: () => void;
}

// The Add/Edit form content for a single timeline event window — opened via
// useAddEditWindow instead of nesting a Modal inside TimelineWindow (KAN-109,
// following the pattern proven on Notes in KAN-107).
export function EventFormWindow({
  campaignId,
  mode,
  onSaved,
  onClose,
}: EventFormWindowProps) {
  const [{ data: entitiesData }] = useAllEntities({ campaignId });
  const [{ data: sessionsData }] = useQuery({
    query: SessionsDocument,
    variables: { campaignId },
  });
  const [createState, createEvent] = useMutation(CreateEventDocument);
  const [updateState, updateEvent] = useMutation(UpdateEventDocument);

  // The participant attaches/detaches run after the event write and are
  // part of the same save: while they are in flight Save stays disabled and
  // the window stays blocked, or a second click re-issued the same attaches.
  const [syncing, setSyncing] = useState(false);
  const busy = createState.fetching || updateState.fetching || syncing;

  // Forms have nothing to "refresh" — only the blocking loading state
  // applies while a save is in flight.
  useWindowChromeSync(busy);

  // Any edit since the window opened, so Escape, the X, a minimize or a
  // shell swap ask before throwing the draft away. The Combobox and the
  // participant checkboxes set it directly: picking a Combobox option fires
  // no DOM change event for the Form's onChange to see.
  const [edited, setEdited] = useState(false);
  useWindowUnsavedChanges(edited);
  const [, attachParticipant] = useMutation(AttachParticipantDocument);
  const [, detachParticipant] = useMutation(DetachParticipantDocument);

  const initialEvent = mode.mode === "edit" ? mode.item : null;
  const [selectedParticipantIds, setSelectedParticipantIds] = useState<
    string[]
  >(initialEvent?.participants.map((p) => p.id) ?? []);
  // What the server holds, as far as this form knows. A save whose
  // participant sync partly fails keeps the form open, and the retry must
  // diff against what actually landed — and, in create mode, update the
  // event the first attempt created rather than create a second one.
  const savedParticipantIdsRef = useRef<string[]>(
    initialEvent?.participants.map((p) => p.id) ?? [],
  );
  const [createdEventId, setCreatedEventId] = useState<string | null>(null);
  // The event's fields as this form last knew the server held them — the
  // baseline an update is diffed against, so only what this user edited is
  // sent. Advanced after each successful write.
  const savedFieldsRef = useRef<EventFields | null>(
    initialEvent ? eventFields(initialEvent) : null,
  );
  const [syncError, setSyncError] = useState<string | null>(null);

  const entities = entitiesData?.entities ?? [];
  const sessions = sessionsData?.sessions ?? [];
  const [sessionId, setSessionId] = useState(initialEvent?.sessionId ?? "");
  const sessionOptions: ComboboxOption[] = [
    { id: "", label: "— none —" },
    ...sessions.map((session) => ({
      id: session.id,
      // `date` is an ISO timestamp at UTC midnight: sliced to the day so
      // formatDate renders that day, as SessionsWindow does.
      label: `#${session.sessionNumber} — ${formatDate(session.date.slice(0, 10))}`,
    })),
  ];

  // The API refuses an event past MAX_EVENT_PARTICIPANTS, one attach at a
  // time, so ticking a 101st box used to end in a generic "Couldn't update
  // participants." after the save. Stopped at the box instead.
  const atParticipantCap =
    selectedParticipantIds.length >= MAX_EVENT_PARTICIPANTS;

  function toggleParticipant(entityId: string) {
    setEdited(true);
    setSelectedParticipantIds((current) =>
      current.includes(entityId)
        ? current.filter((id) => id !== entityId)
        : current.length >= MAX_EVENT_PARTICIPANTS
          ? current
          : [...current, entityId],
    );
  }

  /** True when every attach and detach landed. */
  async function syncParticipants(eventId: string): Promise<boolean> {
    const previousIds = savedParticipantIdsRef.current;
    const added = selectedParticipantIds.filter(
      (id) => !previousIds.includes(id),
    );
    const removed = previousIds.filter(
      (id) => !selectedParticipantIds.includes(id),
    );

    const [addResults, removeResults] = await Promise.all([
      Promise.all(
        added.map((entityId) => attachParticipant({ eventId, entityId })),
      ),
      Promise.all(
        removed.map((entityId) => detachParticipant({ eventId, entityId })),
      ),
    ]);

    const failedAdds = added.filter((_, i) => addResults[i]?.error);
    const failedRemoves = removed.filter((_, i) => removeResults[i]?.error);
    savedParticipantIdsRef.current = [
      ...previousIds.filter(
        (id) => !removed.includes(id) || failedRemoves.includes(id),
      ),
      ...added.filter((id) => !failedAdds.includes(id)),
    ];

    return failedAdds.length === 0 && failedRemoves.length === 0;
  }

  /**
   * Finishes a save once the event itself is written. A failed participant
   * change used to be dropped while the form closed as though it had saved.
   */
  async function finishSave(eventId: string) {
    setSyncing(true);
    let synced: boolean;
    try {
      synced = await syncParticipants(eventId);
    } finally {
      setSyncing(false);
    }
    if (synced) {
      onSaved();
      onClose();
      return;
    }
    // The event did save, so the list behind this form should show it.
    onSaved();
    setSyncError("Couldn't update participants.");
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) {
      return;
    }
    setSyncError(null);

    const form = event.currentTarget;
    const data = new FormData(form);
    const title = String(data.get("title") ?? "").trim();
    const description = String(data.get("description") ?? "").trim();
    const occurredAt = String(data.get("occurredAt") ?? "").trim();
    const sessionId = String(data.get("sessionId") ?? "") || null;
    const visibility = String(
      data.get("visibility") ?? "PUBLIC",
    ) as EventVisibility;

    if (!title || !occurredAt) {
      return;
    }

    const existingId = mode.mode === "edit" ? mode.item.id : createdEventId;
    const fields: EventFields = {
      title,
      description: description || null,
      occurredAt,
      sessionId,
      visibility,
    };

    if (existingId === null) {
      const result = await createEvent({
        input: { campaignId, ...fields },
      });
      if (result.data?.createEvent) {
        savedFieldsRef.current = fields;
        setCreatedEventId(result.data.createEvent.id);
        await finishSave(result.data.createEvent.id);
      }
    } else {
      const result = await updateEvent({
        input: {
          id: existingId,
          ...changedFields(savedFieldsRef.current, fields),
        },
      });
      if (result.data?.updateEvent) {
        savedFieldsRef.current = fields;
        await finishSave(existingId);
      }
    }
  }

  const formError =
    syncError ??
    formatGraphQLError(
      mode.mode === "create" && createdEventId === null
        ? createState.error
        : updateState.error,
    );

  return (
    <Form onSubmit={handleSubmit} onChange={() => setEdited(true)}>
      <FormError>{formError}</FormError>
      <FormField label="Title" htmlFor="event-title">
        <Input
          id="event-title"
          name="title"
          defaultValue={initialEvent?.title ?? ""}
          maxLength={MAX_EVENT_TITLE_LENGTH}
          required
        />
      </FormField>
      <FormField label="Description" htmlFor="event-description">
        <Textarea
          id="event-description"
          name="description"
          defaultValue={initialEvent?.description ?? ""}
          maxLength={MAX_EVENT_DESCRIPTION_LENGTH}
          rows={3}
        />
      </FormField>
      <FormField label="Order (in-fiction)" htmlFor="event-occurredAt">
        <Input
          id="event-occurredAt"
          name="occurredAt"
          placeholder="e.g. Day 14, after the festival"
          defaultValue={initialEvent?.occurredAt ?? ""}
          maxLength={MAX_EVENT_OCCURRED_AT_LENGTH}
          required
        />
      </FormField>
      <FormField label="Visibility" htmlFor="event-visibility">
        <Select
          id="event-visibility"
          name="visibility"
          defaultValue={initialEvent?.visibility ?? "PUBLIC"}
        >
          {VISIBILITY_LABELS.map(([value, label]) => (
            <option key={value} value={value}>
              {label}
            </option>
          ))}
        </Select>
      </FormField>
      <FormField label="Logged in session" htmlFor="event-sessionId">
        <Combobox
          id="event-sessionId"
          name="sessionId"
          className={styles.sessionSelect}
          value={sessionId}
          onChange={(next) => {
            setSessionId(next);
            setEdited(true);
          }}
          options={sessionOptions}
        />
      </FormField>
      <FormField
        label="Participants"
        htmlFor="event-participants"
        error={
          atParticipantCap
            ? `An event can have at most ${MAX_EVENT_PARTICIPANTS} participants.`
            : undefined
        }
      >
        <div className={styles.participantChecks} id="event-participants">
          {entities.map((entity) => {
            const checked = selectedParticipantIds.includes(entity.id);

            return (
              <Checkbox
                key={entity.id}
                label={entity.name}
                checked={checked}
                disabled={!checked && atParticipantCap}
                onChange={() => toggleParticipant(entity.id)}
              />
            );
          })}
        </div>
      </FormField>
      <CancelSaveActions onCancel={onClose} busy={busy} />
    </Form>
  );
}
