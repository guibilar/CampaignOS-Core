import { useState } from "react";
import { useMutation, useQuery } from "urql";
import { Check, ImagePlus, Pencil, Trash2, X } from "lucide-react";
import {
  Badge,
  Button,
  EmptyState,
  FormError,
  Icon,
  IconButton,
  ImageCropper,
  Link,
  useFilePicker,
} from "@campaignos/ui";
import type { CropAspect } from "@campaignos/ui";

import {
  EventDocument,
  RemoveEventImageDocument,
  UploadEventImageDocument,
} from "../gql/graphql";
import { useAddEditWindow } from "../hooks/useAddEditWindow";
import { useCampaignRole } from "../hooks/useCampaignRole";
import { useImageCropUpload } from "../hooks/useImageCropUpload";
import { useIsScenario } from "../hooks/useIsScenario";
import { useOpenEntityWindow } from "../hooks/useOpenEntityWindow";
import { useOpenImageWindow } from "../hooks/useOpenImageWindow";
import { resolveUploadUrl } from "../lib/apiOrigin";
import { formatGraphQLError } from "../lib/graphqlError";
import { useLiveRefresh } from "../lib/LiveUpdatesContext";
import { windowQueryGate } from "./WindowQueryGate";
import { StaleNotice } from "./StaleNotice";
import { ACCEPTED_IMAGE_TYPES } from "../lib/imageUploads";
import {
  useWindowChromeSync,
  useWindowTitleBarAction,
} from "../lib/WindowChromeContext";
import { EventFormWindow } from "./EventFormWindow";
import { ForceOpenEventAction } from "./ForceOpenEventAction";
import type { EventRow } from "./EventFormWindow";
import { useLatestError } from "../hooks/useLatestError";
import styles from "./EventWindow.module.css";

// Wide by default, unlike the entity portrait's 1:1 — an event illustration is
// a scene, not a face.
const SCENE_ASPECT_OPTIONS: CropAspect[] = [16 / 9, 4 / 3, 1, "free"];

export interface EventWindowProps {
  eventId: string;
  campaignId: string;
}

// Read-first view of one timeline event, the same split NoteViewWindow makes:
// this window renders, the event-form window edits. The Timeline list clamps a
// description to two lines and shows three participants; this is where the
// whole thing is legible, and where an event's image lives.
export function EventWindow({ eventId, campaignId }: EventWindowProps) {
  const { isWriter, members } = useCampaignRole(campaignId);
  const isScenario = useIsScenario(campaignId);
  const [{ data, fetching, error }, reexecuteEvent] = useQuery({
    query: EventDocument,
    variables: { id: eventId },
    // cache-and-network, not the default cache-first, and this is load-bearing
    // rather than cosmetic. Query.event is nullable in the SDL, so a FORBIDDEN
    // throw comes back as `data: { event: null }` *with* errors — which urql's
    // document cache happily stores. A Player who hit this event while it was
    // still Storyteller-only (a window restored by dynamicWindowRegistry, say)
    // would then have "You can no longer view this event" cached, and a
    // Storyteller force-opening the event would push them a window rendering
    // exactly that. Same reasoning DiceRollsWindow states for its own query.
    requestPolicy: "cache-and-network",
  });

  const [uploadState, uploadImage] = useMutation(UploadEventImageDocument);
  const [removeState, removeImage] = useMutation(RemoveEventImageDocument);
  const [confirmingRemove, setConfirmingRemove] = useState(false);

  const sceneUpload = useImageCropUpload({
    aspect: 16 / 9,
    aspectOptions: SCENE_ASPECT_OPTIONS,
    onUpload: async (file) => {
      const result = await uploadImage({ eventId, file });

      if (result.data?.uploadEventImage) {
        refetch();
      }
    },
  });
  const imagePicker = useFilePicker({
    accept: ACCEPTED_IMAGE_TYPES,
    onFileSelected: sceneUpload.pickFile,
  });

  const openEntityWindow = useOpenEntityWindow(campaignId);
  const openImageWindow = useOpenImageWindow();
  // Same idPrefix and geometry as TimelineWindow and the entity Timeline tab,
  // on purpose: editing an event from any of the three lands on the one
  // event-form:{id} window rather than opening a second copy of the form.
  const { openAddEditWindow } = useAddEditWindow({
    idPrefix: "event-form",
    width: 440,
    height: 560,
  });

  function refetch() {
    reexecuteEvent({ requestPolicy: "network-only" });
  }

  useLiveRefresh(["EVENT"], refetch, { id: eventId });
  // Participant chips are entity names filtered by the viewer's access, and
  // the session line is gated on seeing the session: a rename, a hidden NPC
  // or a session made private changes this window without the event itself
  // changing, so those pings re-read it too.
  useLiveRefresh(["ENTITY", "SESSION"], refetch);
  useWindowChromeSync(fetching, refetch);

  const event = data?.event;

  // Titlebar rather than the body's action row, for the same reason
  // EntityWindow puts its copy there (see entityWindow/EntityTitleBarAction):
  // a window-level push shouldn't scroll away with the content. Called
  // unconditionally because it's a hook — it sits above the early returns
  // below and is passed null when the action shouldn't show. No
  // eventWindow/EventTitleBarAction wrapper: EntityTitleBarAction earns its
  // file by bundling three actions and a delete modal; one action doesn't.
  useWindowTitleBarAction(
    isWriter && event && !isScenario ? (
      <ForceOpenEventAction
        campaignId={campaignId}
        eventId={event.id}
        visibility={event.visibility}
        members={members}
        idPrefix={`event-window-${event.id}`}
      />
    ) : null,
  );

  function openIllustrationWindow() {
    if (!event?.image) {
      return;
    }

    // campaignId is passed so the window offers the Storyteller's "Show to
    // players" action — which shows the illustration alone, without the
    // event's title, its participants or the fact that it is Storyteller-only.
    openImageWindow({
      key: `event-${event.id}`,
      title: `${event.title} — Image`,
      path: event.image,
      alt: `${event.title} illustration`,
      campaignId,
    });
  }

  function openEditWindow() {
    if (!event) {
      return;
    }

    const row: EventRow = {
      id: event.id,
      title: event.title,
      description: event.description,
      occurredAt: event.occurredAt,
      visibility: event.visibility,
      sessionId: event.sessionId,
      session: event.session,
      participants: event.participants.map((participant) => ({
        id: participant.id,
        name: participant.name,
      })),
    };

    openAddEditWindow<EventRow>(
      { mode: "edit", item: row },
      `Edit: ${event.title}`,
      (close) => (
        <EventFormWindow
          campaignId={campaignId}
          mode={{ mode: "edit", item: row }}
          onSaved={refetch}
          onClose={close}
        />
      ),
    );
  }

  const uploadError = useLatestError(
    sceneUpload.error ?? undefined,
    formatGraphQLError(uploadState.error),
    formatGraphQLError(removeState.error),
  );

  // The error case is reachable in normal use, not just on a network fault:
  // Query.event throws FORBIDDEN for a Player on a STORYTELLER event, so a
  // window restored from before the Storyteller hid it lands here on the next
  // reload — hence the fallback sentence rather than "Unable to load".
  const gate = windowQueryGate({
    fetching: fetching && !data,
    error,
    loaded: Boolean(data),
    noun: "event",
    errorFallback: "You can no longer view this event.",
  });
  if (gate) {
    return gate;
  }

  if (!event) {
    return <EmptyState>This event is no longer available.</EmptyState>;
  }

  return (
    <div className={styles.wrap}>
      <StaleNotice error={error} noun="event" onRetry={refetch} />
      {event.image ? (
        <div className={styles.imageWrap}>
          {/* Click to open it full size, the same way an entity's portrait
              does — the window it opens is where the Storyteller's "Show to
              players" action lives, so this is also how an event's
              illustration reaches the table. */}
          <button
            type="button"
            className={styles.imageButton}
            onClick={openIllustrationWindow}
            aria-label={`View full image for ${event.title}`}
          >
            {/* Through resolveUploadUrl: /uploads is served by the API, not by
                the web origin, so a bare path 404s in dev. */}
            <img
              className={styles.image}
              src={resolveUploadUrl(event.image)}
              alt=""
            />
          </button>
          {isWriter ? (
            <div className={styles.imageActions}>
              <IconButton
                icon={ImagePlus}
                label="Replace image"
                onClick={imagePicker.open}
                disabled={uploadState.fetching}
              />
              {/* Two steps, like every other delete: it sits right beside
                  Replace and has no undo. */}
              {confirmingRemove ? (
                <>
                  <IconButton
                    icon={Check}
                    label="Confirm removing the image"
                    variant="danger"
                    disabled={removeState.fetching}
                    onClick={async () => {
                      const result = await removeImage({ eventId });
                      if (result.data?.removeEventImage) {
                        setConfirmingRemove(false);
                        refetch();
                      }
                    }}
                  />
                  <IconButton
                    icon={X}
                    label="Keep the image"
                    variant="ghost"
                    onClick={() => setConfirmingRemove(false)}
                  />
                </>
              ) : (
                <IconButton
                  icon={Trash2}
                  label="Remove image"
                  variant="danger"
                  onClick={() => setConfirmingRemove(true)}
                />
              )}
            </div>
          ) : null}
        </div>
      ) : isWriter ? (
        <Button
          type="button"
          variant="secondary"
          onClick={imagePicker.open}
          disabled={uploadState.fetching}
        >
          <Icon icon={ImagePlus} size={14} aria-hidden="true" />
          {uploadState.fetching ? "Uploading…" : "Add an image"}
        </Button>
      ) : null}

      <input {...imagePicker.inputProps} />
      {sceneUpload.cropperProps ? (
        <ImageCropper {...sceneUpload.cropperProps} />
      ) : null}
      {uploadError ? <FormError>{uploadError}</FormError> : null}

      <div className={styles.header}>
        <h2 className={styles.title}>{event.title}</h2>
        <div className={styles.meta}>
          {/* A label, not a date and not the sort key — the title attribute
              says so, because "Day 2" sitting below "Day 10" otherwise reads
              as a bug rather than as the order someone chose. */}
          <span
            className={styles.occurredAt}
            title="An in-fiction label. The timeline's order is set by hand, not from this."
          >
            {event.occurredAt}
          </span>
          {event.session ? (
            <Badge
              size="sm"
              title={`Logged in session #${event.session.sessionNumber}`}
            >
              {`Session #${event.session.sessionNumber}`}
            </Badge>
          ) : null}
          {event.visibility === "STORYTELLER" ? (
            <Badge
              variant="neutral"
              size="sm"
              title="Hidden from Players and Observers"
            >
              Storyteller only
            </Badge>
          ) : null}
        </div>
      </div>

      {event.participants.length > 0 ? (
        <div className={styles.participants}>
          {event.participants.map((participant) => (
            <Link
              key={participant.id}
              as="button"
              type="button"
              className={styles.participant}
              onClick={() => openEntityWindow(participant)}
            >
              {participant.name}
            </Link>
          ))}
        </div>
      ) : null}

      {event.description ? (
        <p className={styles.description}>{event.description}</p>
      ) : (
        <EmptyState>No description yet.</EmptyState>
      )}

      {isWriter ? (
        <div className={styles.actions}>
          <Button type="button" variant="secondary" onClick={openEditWindow}>
            <Icon icon={Pencil} size={14} aria-hidden="true" />
            Edit
          </Button>
        </div>
      ) : null}
    </div>
  );
}
