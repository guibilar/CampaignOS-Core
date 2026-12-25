import { useEffect, useMemo, useRef, useState } from "react";
import { useMutation, useQuery } from "urql";
import { Check, GripVertical, Pencil, Plus, Trash2, X } from "lucide-react";
import {
  Badge,
  Button,
  Combobox,
  EmptyState,
  FormError,
  Icon,
  IconButton,
  Link,
  OverflowMenu,
  OverflowMenuItem,
  RowActions,
  SearchInput,
  VisuallyHidden,
} from "@campaignos/ui";
import type { ComboboxOption } from "@campaignos/ui";

import {
  DeleteEventDocument,
  EventsDocument,
  MoveEventDocument,
} from "../gql/graphql";
import { useAllEntities } from "../hooks/useAllEntities";
import { useCampaignContext } from "../lib/CampaignContext";
import { useLiveRefresh } from "../lib/LiveUpdatesContext";
import { useAddEditWindow } from "../hooks/useAddEditWindow";
import { useCoarsePointer } from "../hooks/useCoarsePointer";
import { useConfirmDelete } from "../hooks/useConfirmDelete";
import { useListReorder } from "../hooks/useListReorder";
import { useOpenEventWindow } from "../hooks/useOpenEventWindow";
import { EventFormWindow } from "./EventFormWindow";
import type { EventRow } from "./EventFormWindow";
import { formatGraphQLError } from "../lib/graphqlError";
import { useWindowChromeSync } from "../lib/WindowChromeContext";
import { windowQueryGate } from "./WindowQueryGate";
import { StaleNotice } from "./StaleNotice";
import styles from "./TimelineWindow.module.css";

// Events with a long cast would otherwise wrap into several rows of chips
// and push the rest of the timeline off screen.
const MAX_VISIBLE_PARTICIPANTS = 3;

export function TimelineWindow() {
  const { campaignId, isWriter } = useCampaignContext();

  const [{ data: eventsData, fetching, error }, reexecuteEvents] = useQuery({
    query: EventsDocument,
    variables: { campaignId },
  });
  const [{ data: entitiesData }] = useAllEntities({ campaignId });

  const [deleteState, deleteEvent] = useMutation(DeleteEventDocument);
  const [, moveEvent] = useMutation(MoveEventDocument);
  const { openAddEditWindow, closeAddEditWindow } = useAddEditWindow({
    idPrefix: "event-form",
    width: 440,
    height: 560,
  });

  const confirmDelete = useConfirmDelete();
  const [searchText, setSearchText] = useState("");
  const [filterParticipantId, setFilterParticipantId] = useState("");
  // The order to paint while moves are in flight, so a row stays where it
  // was dropped instead of snapping back for the round trip.
  //
  // `pinned` holds it while any move is still queued: a refetch that lands
  // between two queued moves describes the first one only, and must not
  // repaint the row one step short of where the user put it. Once the queue
  // drains it is unpinned against the response current at that moment
  // (`basedOn`), so it expires by itself the moment the refetch after the
  // last move arrives — no window where a stale local order outranks the
  // server's.
  const [optimistic, setOptimistic] = useState<{
    ids: string[];
    pinned: boolean;
    basedOn: typeof eventsData;
  } | null>(null);
  // Moves go to the server one at a time, in the order they were made. Each
  // anchor is computed from the order the previous move produced, and the
  // server takes its timeline lock only after its own reads — two moves sent
  // together can apply in either order and leave the row a step short.
  const moveQueueRef = useRef<Promise<void>>(Promise.resolve());
  const movesInFlightRef = useRef(0);
  // Kept separately from the mutation state: that is the last move's result, so a
  // failed move followed by a successful one would hide the failure.
  const [moveFailure, setMoveFailure] = useState<string | null>(null);
  const eventsDataRef = useRef(eventsData);

  useEffect(() => {
    eventsDataRef.current = eventsData;
  }, [eventsData]);
  const scrollAreaRef = useRef<HTMLDivElement | null>(null);
  const openEventWindow = useOpenEventWindow(campaignId);
  // Two 44px buttons on every row cost 92px of a 327px row on a 375px phone
  // — 28% of it, permanently, since there is no hover to hide them behind.
  // That squeezed titles into four-line wraps and dropped the screen to
  // ~2.5 events. Behind one trigger they cost 44px. The desktop keeps both
  // buttons: they cost nothing there, being hidden until the row is pointed
  // at, and a menu would add a click to actions that currently take one.
  const isCoarsePointer = useCoarsePointer();

  const entities = entitiesData?.entities ?? [];
  const participantOptions: ComboboxOption[] = [
    { id: "", label: "All participants" },
    ...entities.map((entity) => ({ id: entity.id, label: entity.name })),
  ];

  // Rendered in the order the server sent, deliberately unsorted here. The
  // API orders by sortOrder with total tiebreakers, so re-sorting on the
  // client could only disagree with it — and a disagreement would make the
  // row index the drag anchor is computed from point at the wrong event.
  const events: EventRow[] = useMemo(() => {
    const fetched = eventsData?.events ?? [];

    // Applies only while the response it was computed against is still the
    // current one. A landed refetch replaces that response and the optimistic
    // order stops applying on its own.
    if (
      !optimistic ||
      (!optimistic.pinned && optimistic.basedOn !== eventsData)
    ) {
      return fetched;
    }

    // Reordered by the ids the drop produced. Anything the optimistic list
    // does not mention (an event created elsewhere since) keeps its place at
    // the end rather than vanishing until the refetch lands.
    const byId = new Map(fetched.map((event) => [event.id, event]));
    const moved = optimistic.ids
      .map((id) => byId.get(id))
      .filter(
        (event): event is (typeof fetched)[number] => event !== undefined,
      );
    const rest = fetched.filter((event) => !optimistic.ids.includes(event.id));

    return [...moved, ...rest];
  }, [eventsData, optimistic]);

  const visibleEvents = useMemo(() => {
    const needle = searchText.trim().toLowerCase();
    return events.filter((event) => {
      const matchesSearch =
        !needle ||
        event.title.toLowerCase().includes(needle) ||
        (event.description ?? "").toLowerCase().includes(needle);
      const matchesParticipant =
        !filterParticipantId ||
        event.participants.some((p) => p.id === filterParticipantId);
      return matchesSearch && matchesParticipant;
    });
  }, [events, searchText, filterParticipantId]);

  function refetch() {
    reexecuteEvents({ requestPolicy: "network-only" });
  }

  // Dropping into a gap is ambiguous when rows are hidden between the two
  // either side of it, so reordering is off while anything narrows the list.
  const isFiltering = searchText.trim() !== "" || filterParticipantId !== "";
  const canReorder = isWriter && !isFiltering;

  function handleMove(
    movedId: string,
    afterId: string | null,
    nextIds: string[],
  ) {
    setOptimistic({ ids: nextIds, pinned: true, basedOn: eventsData });
    setMoveFailure(null);
    movesInFlightRef.current += 1;

    moveQueueRef.current = moveQueueRef.current.then(async () => {
      const result = await moveEvent({
        eventId: movedId,
        afterEventId: afterId,
      });

      if (!result.data?.moveEvent) {
        // Reported, but the moves queued behind it still run: each names its
        // own anchor, so they remain meaningful, and the refetch once the
        // queue drains paints whatever the server actually holds.
        setMoveFailure(
          formatGraphQLError(result.error) ?? "Couldn't move the event.",
        );
      }

      movesInFlightRef.current -= 1;

      if (movesInFlightRef.current === 0) {
        // Unpinned rather than cleared: clearing would paint the pre-move list
        // for the length of the refetch, so the row would visibly jump back
        // and then forward again. It expires when the refetch lands.
        setOptimistic((current) =>
          current
            ? { ...current, pinned: false, basedOn: eventsDataRef.current }
            : null,
        );
        refetch();
      }
    });
  }

  const { handleProps, consumeSuppressedClick, announcement } = useListReorder({
    containerRef: scrollAreaRef,
    itemIds: visibleEvents.map((event) => event.id),
    enabled: canReorder,
    draggingClassName: styles.dragging,
    dropIndicatorClassName: styles.dropAfter,
    onMove: handleMove,
  });

  function openCreateWindow() {
    openAddEditWindow<EventRow>({ mode: "create" }, "New Event", (close) => (
      <EventFormWindow
        campaignId={campaignId}
        mode={{ mode: "create" }}
        onSaved={refetch}
        onClose={close}
      />
    ));
  }

  function openEditWindow(event: EventRow) {
    openAddEditWindow<EventRow>(
      { mode: "edit", item: event },
      `Edit: ${event.title}`,
      (close) => (
        <EventFormWindow
          campaignId={campaignId}
          mode={{ mode: "edit", item: event }}
          onSaved={refetch}
          onClose={close}
        />
      ),
    );
  }

  async function handleDelete(id: string) {
    const result = await deleteEvent({ id });
    if (result.data?.deleteEvent) {
      confirmDelete.cancel();
      closeAddEditWindow(id);
      refetch();
    }
  }

  // The timeline is a shared narrative surface: an event another Storyteller
  // files lands here without anyone reaching for refresh. ENTITY and SESSION
  // too: participant chips are entity names filtered by the viewer's access,
  // and the session badge is gated on seeing the session — a rename, a hidden
  // NPC or a session made private changes what this list should show without
  // any event changing.
  useLiveRefresh(["EVENT", "ENTITY", "SESSION"], refetch);
  useWindowChromeSync(fetching, refetch);

  // Only the first load blocks (see CountersWindow): a refetch after every
  // write and every live ping would otherwise unmount the list, losing the
  // scroll position and the keyboard focus a reorder handle was holding.
  const gate = windowQueryGate({
    fetching: fetching && !eventsData,
    error,
    loaded: Boolean(eventsData),
    noun: "timeline",
  });
  if (gate) {
    return gate;
  }

  const deleteError = formatGraphQLError(deleteState.error);

  return (
    <div className={styles.wrap}>
      <StaleNotice error={error} noun="timeline" onRetry={refetch} />
      <div className={styles.filters}>
        <SearchInput
          className={styles.searchInput}
          placeholder="Search title or description…"
          aria-label="Search events"
          value={searchText}
          onChange={(e) => setSearchText(e.target.value)}
        />
        <Combobox
          id="timeline-participant-filter"
          className={styles.participantSelect}
          aria-label="Filter by participant"
          value={filterParticipantId}
          onChange={setFilterParticipantId}
          options={participantOptions}
        />
      </div>

      {deleteError ? <FormError>{deleteError}</FormError> : null}
      {moveFailure ? <FormError>{moveFailure}</FormError> : null}
      <VisuallyHidden aria-live="polite">{announcement}</VisuallyHidden>

      {/* Said rather than silently shown: with the handles disabled and no
          explanation, the feature just looks broken. */}
      {isWriter && isFiltering ? (
        <p className={styles.reorderHint}>
          Clear the search and participant filter to reorder events.
        </p>
      ) : null}

      <div className={styles.scrollArea} ref={scrollAreaRef}>
        <ol className={styles.timeline}>
          {visibleEvents.map((event) => {
            const shownParticipants = event.participants.slice(
              0,
              MAX_VISIBLE_PARTICIPANTS,
            );
            const hiddenParticipants = event.participants.slice(
              MAX_VISIBLE_PARTICIPANTS,
            );
            return (
              <li
                key={event.id}
                className={styles.item}
                data-reorder-id={event.id}
                data-row-actions-host
              >
                {isWriter ? (
                  <span
                    className={styles.dragHandle}
                    role="button"
                    tabIndex={canReorder ? 0 : -1}
                    aria-disabled={!canReorder}
                    aria-label={
                      canReorder
                        ? `Reorder ${event.title}`
                        : `Reordering unavailable while filtered`
                    }
                    title={
                      canReorder
                        ? "Drag to reorder, or use the arrow keys"
                        : "Clear the filters to reorder"
                    }
                    {...handleProps(event.id)}
                  >
                    <Icon icon={GripVertical} size={14} aria-hidden="true" />
                  </span>
                ) : null}
                <div className={styles.body}>
                  <Link
                    as="button"
                    type="button"
                    className={styles.title}
                    onClick={() => {
                      // The click that ends a drag is the drag's, not the
                      // row's — without this every reorder would also open a
                      // window.
                      if (consumeSuppressedClick()) {
                        return;
                      }
                      openEventWindow(event.id, event.title);
                    }}
                  >
                    {event.title}
                  </Link>
                  <div className={styles.tags}>
                    {/* Only ever rendered for a Storyteller — the API filters
                        STORYTELLER events out of a Player's list entirely, so
                        this badge marks what the table cannot see rather than
                        hiding anything itself. */}
                    {event.visibility === "STORYTELLER" ? (
                      <Badge
                        variant="neutral"
                        size="sm"
                        title="Hidden from Players and Observers"
                      >
                        Storyteller only
                      </Badge>
                    ) : null}
                    {shownParticipants.map((p) => (
                      <Badge key={p.id} size="sm">
                        {p.name}
                      </Badge>
                    ))}
                    {hiddenParticipants.length > 0 ? (
                      <Badge
                        size="sm"
                        title={hiddenParticipants.map((p) => p.name).join(", ")}
                      >
                        {`+${hiddenParticipants.length}`}
                      </Badge>
                    ) : null}
                    {event.session ? (
                      <Badge
                        size="sm"
                        title={`Logged in Session #${event.session.sessionNumber}`}
                      >
                        {`#${event.session.sessionNumber}`}
                      </Badge>
                    ) : null}
                  </div>
                  {event.description ? (
                    <p className={styles.recap}>{event.description}</p>
                  ) : null}
                </div>
                {isWriter ? (
                  <RowActions pinned={confirmDelete.isConfirming(event.id)}>
                    {/* The confirmation is the same two buttons on both
                        pointers, deliberately: it is a two-second state that
                        has to be unmissable and cancellable in one tap, which
                        is the one thing a menu is worse at. */}
                    {confirmDelete.isConfirming(event.id) ? (
                      <>
                        <IconButton
                          icon={Check}
                          label={`Confirm delete of ${event.title}`}
                          variant="danger"
                          disabled={deleteState.fetching}
                          onClick={() => handleDelete(event.id)}
                        />
                        <IconButton
                          icon={X}
                          label="Cancel delete"
                          variant="ghost"
                          onClick={() => confirmDelete.cancel()}
                        />
                      </>
                    ) : isCoarsePointer ? (
                      <OverflowMenu label={`Actions for ${event.title}`}>
                        {(close) => (
                          <>
                            <OverflowMenuItem
                              icon={Pencil}
                              onClick={() => {
                                close();
                                openEditWindow(event);
                              }}
                            >
                              Edit
                            </OverflowMenuItem>
                            <OverflowMenuItem
                              icon={Trash2}
                              onClick={() => {
                                close();
                                confirmDelete.arm(event.id);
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
                          label={`Edit ${event.title}`}
                          onClick={() => openEditWindow(event)}
                        />
                        <IconButton
                          icon={Trash2}
                          label={`Delete ${event.title}`}
                          onClick={() => confirmDelete.arm(event.id)}
                        />
                      </>
                    )}
                  </RowActions>
                ) : null}
              </li>
            );
          })}
          {visibleEvents.length === 0 ? (
            <li>
              <EmptyState>
                {isFiltering && events.length > 0
                  ? "No events match these filters."
                  : "No events yet."}
              </EmptyState>
            </li>
          ) : null}
        </ol>
      </div>

      {isWriter ? (
        <Button type="button" onClick={openCreateWindow}>
          <Icon icon={Plus} size={15} aria-hidden="true" />
          New event
        </Button>
      ) : null}
    </div>
  );
}
