import { useEffect, useRef, useState } from "react";
import type { FormEvent, KeyboardEvent, UIEvent } from "react";
import { useMutation, useQuery } from "urql";
import { ArrowDown, Check, Pencil, Trash2, X } from "lucide-react";
import {
  Button,
  Checkbox,
  EmptyState,
  FormError,
  IconButton,
  RowActions,
  Textarea,
  cx,
} from "@campaignos/ui";

import {
  CampaignDocument,
  DeleteChatMessageDocument,
  EditChatMessageDocument,
  MeDocument,
  SendChatMessageDocument,
} from "../gql/graphql";
import { ChatChannelPicker } from "./ChatChannelPicker";
import type { ChatChannel } from "./ChatChannelPicker";
import { useCampaignContext } from "../lib/CampaignContext";
import { useChatFeed } from "../lib/ChatFeedContext";
import { useChatChannel, useChatDraft } from "../hooks/useChatDraft";
import { useConfirmDelete } from "../hooks/useConfirmDelete";
import { canParticipate, isWritingRole } from "../hooks/useCampaignRole";
import { MAX_CHAT_BODY_LENGTH } from "../lib/fieldLimits";
import { formatTimeOfDay } from "../lib/timestamps";
import { useLatestError } from "../hooks/useLatestError";
import { formatGraphQLError } from "../lib/graphqlError";
import { useWindowChromeSync } from "../lib/WindowChromeContext";
import styles from "./ChatWindow.module.css";

export type { ChatMessageRow } from "../hooks/useCampaignChatFeed";

// How close to the *top* of the scroll area (in px) the user has to get
// before the next, older page loads. The page size itself lives with the feed
// (CHAT_PAGE_SIZE), which owns the query now.
const LOAD_MORE_THRESHOLD_PX = 150;

// How far back from the newest message (in px) the user has to be before the
// jump-to-newest button appears. Roughly a couple of messages' worth: far
// enough that it doesn't flicker in and out while someone nudges the feed,
// close enough that it is there by the time the newest line has left the
// view.
const JUMP_TO_NEWEST_THRESHOLD_PX = 200;

// How long the newest message has to sit on screen before it counts as read.
// Long enough that a burst of table-talk settles into one write, short enough
// that the badge clears while the reader is still looking at the window.
const MARK_READ_DEBOUNCE_MS = 1500;

// How close to the limit the character counter appears at all — a counter
// pinned on screen for every message is noise.
const COUNTER_VISIBLE_FROM = MAX_CHAT_BODY_LENGTH - 200;

const PARTY_CHANNEL: ChatChannel = {
  visibility: "PARTY",
  recipientUserIds: [],
};

// How many whisper recipients are named in a message header before the rest
// become a count. Two, because that is the shape of the thing: a whisper is
// characteristically to one person, occasionally to a pair, and the cases
// that grow past that are "the Storyteller told the three cultists" — where
// the count reads better than the roll call anyway.
//
// The header is one line of an already dense row, and an uncapped join ran
// to three or four of them at the window's default width: a label taller
// than the message it labelled. The full list stays in the title attribute
// so "who exactly?" is still answerable.
const MAX_NAMED_WHISPER_RECIPIENTS = 2;

function describeWhisperRecipients(
  recipients: { user: { displayName: string } }[],
): { label: string; full: string } {
  const names = recipients.map((recipient) => recipient.user.displayName);

  if (names.length === 0) {
    return { label: "nobody", full: "nobody" };
  }

  const full = names.join(", ");

  if (names.length <= MAX_NAMED_WHISPER_RECIPIENTS) {
    return { label: full, full };
  }

  const named = names.slice(0, MAX_NAMED_WHISPER_RECIPIENTS).join(", ");

  return {
    label: `${named} +${names.length - MAX_NAMED_WHISPER_RECIPIENTS} more`,
    full,
  };
}

/**
 * Which register the composer was last left in, per campaign.
 *
 * localStorage rather than the server or WorkspaceState, the same call the
 * soundscape's per-listener levels make: this is a property of how *this*
 * person is playing right now, not of the campaign, and it should not follow
 * them into a different table. Per campaign because one table can be a
 * dialogue-heavy game and the next a planning channel.
 */
const IN_CHARACTER_KEY = "campaignos:chat.inCharacter";

function readInCharacter(campaignId: string): boolean {
  try {
    const raw = window.localStorage.getItem(IN_CHARACTER_KEY);
    const parsed = raw ? (JSON.parse(raw) as Record<string, unknown>) : null;

    return parsed?.[campaignId] === true;
  } catch {
    // A malformed or unavailable store (private mode, quota) must not stop
    // anyone talking. Out of character is the register that renders as
    // everything did before the flag existed, so it is the safe fallback.
    return false;
  }
}

function writeInCharacter(campaignId: string, inCharacter: boolean): void {
  try {
    const raw = window.localStorage.getItem(IN_CHARACTER_KEY);
    const parsed = raw ? (JSON.parse(raw) as Record<string, boolean>) : {};

    window.localStorage.setItem(
      IN_CHARACTER_KEY,
      JSON.stringify({ ...parsed, [campaignId]: inCharacter }),
    );
  } catch {
    // Nothing worth interrupting a send for — the choice just won't outlive
    // this window.
  }
}

export function ChatWindow() {
  const { campaignId, role, isWriter } = useCampaignContext();

  const [{ data: meData }] = useQuery({ query: MeDocument });
  const currentUserId = meData?.me?.id;

  // An OBSERVER follows the conversation without being able to join it —
  // the same split the server enforces via SEND_CHAT_MESSAGE, mirrored here
  // so the composer isn't offered only to fail.
  const canSend = canParticipate(role);

  const {
    messages,
    fetching: pageFetching,
    error: pageError,
    hasMore,
    loadMore,
    refetch,
    markRead,
    // The feed is owned by CampaignDesktopPage, which mounts
    // ChatFeedContext.Provider for the whole campaign desktop — this window
    // is a view over it. That is what keeps messages arriving while the
    // window is minimized (DesktopBoard unmounts a minimized window's
    // content) and what leaves loaded history in place across a close and
    // reopen.
  } = useChatFeed();

  const [{ data: campaignData }] = useQuery({
    query: CampaignDocument,
    variables: { id: campaignId },
  });
  const members = campaignData?.campaign?.members ?? [];

  const [sendState, sendChatMessage] = useMutation(SendChatMessageDocument);
  const [editState, editChatMessage] = useMutation(EditChatMessageDocument);
  const [deleteState, deleteChatMessage] = useMutation(
    DeleteChatMessageDocument,
  );
  // Outside this component's state: the window unmounts when it leaves the
  // foreground, and the draft must not go with it. See useChatDraft.
  const [draft, setDraft] = useChatDraft(campaignId, currentUserId);
  // Which message is open for correction, and the text being corrected. One
  // at a time: the feed scrolls under the editor, and two open editors is a
  // Save clicked on the wrong one.
  // One value, so an answer to an earlier save can tell whether the editor
  // still holds what it saved.
  const [editing, setEditing] = useState<{
    messageId: string;
    draft: string;
  } | null>(null);
  const editDraft = editing?.draft ?? "";
  const confirmDelete = useConfirmDelete();
  // Sticky across sends on purpose: a Storyteller talking behind the screen,
  // or two players passing notes, are both runs of several messages, and
  // snapping back to PARTY after each one is how a secret ends up public.
  // Persisted with the draft: the text was written for this audience, and a
  // draft restored after an unmount onto a channel reset to Party was a
  // whisper posted to the whole table. See useChatChannel.
  const [chosenChannel, setChannel] = useChatChannel(
    campaignId,
    currentUserId,
    PARTY_CHANNEL,
  );
  // Sticky for the same reason, and persisted on top of it: a scene is a run
  // of in-character lines, and re-ticking the box for each one is the kind of
  // friction that stops the distinction being marked at all.
  const [inCharacter, setInCharacter] = useState(() =>
    readInCharacter(campaignId),
  );

  // The picker stops offering "Storyteller only" the moment the role loses
  // it, but the sticky choice above stayed — so a writer demoted mid-session
  // kept sending to a channel the server now refuses them. Derived rather
  // than reset, so the choice is simply not honoured while it isn't allowed.
  const canUseStorytellerChannel = isWritingRole(role);
  //
  // A whisper's recipients are derived the same way: only those still
  // whisperable (a current member other than you) are honoured, for display
  // and for sending. The choice is sticky, and a recipient who left the
  // campaign — or yourself, picked in the moment before `me` resolved and the
  // picker stopped offering you — stayed selected with no chip to untick, so
  // every send failed until the channel was changed.
  const whisperableIds = new Set(
    members
      .map((member) => member.userId)
      .filter((userId) => userId !== currentUserId),
  );
  const channel: ChatChannel =
    chosenChannel.visibility === "STORYTELLER" && !canUseStorytellerChannel
      ? PARTY_CHANNEL
      : chosenChannel.visibility === "WHISPER"
        ? {
            visibility: "WHISPER",
            recipientUserIds: chosenChannel.recipientUserIds.filter((userId) =>
              whisperableIds.has(userId),
            ),
          }
        : chosenChannel;

  function chooseRegister(next: boolean) {
    setInCharacter(next);
    writeInCharacter(campaignId, next);
  }

  useWindowChromeSync(pageFetching, refetch);

  /**
   * Marking read is the window's job, not the feed's: the feed keeps running
   * with the window minimized or closed, and messages arriving then are
   * exactly the ones the badge exists to announce.
   *
   * Debounced rather than fired per message — a busy exchange would otherwise
   * be one mutation per line — and re-armed on every change to the newest
   * cursor, so a burst settles into a single write.
   */
  const newestCursor = messages[0]?.cursor;

  const scrollAreaRef = useRef<HTMLDivElement>(null);
  // Whether the newest message is out of view. Drives the jump button below;
  // false whenever the feed is too short to scroll, which is why the button
  // never appears on a quiet table.
  const [awayFromNewest, setAwayFromNewest] = useState(false);

  // Only something the member could actually be looking at counts as read: a
  // message that lands while the tab is hidden, or while they are scrolled up
  // through history and the newest line is out of view, has not been seen.
  // Tracked as state so coming back to the tab re-arms the timer below.
  const [pageVisible, setPageVisible] = useState(
    () => document.visibilityState === "visible",
  );
  useEffect(() => {
    function onVisibilityChange() {
      setPageVisible(document.visibilityState === "visible");
    }

    document.addEventListener("visibilitychange", onVisibilityChange);
    return () =>
      document.removeEventListener("visibilitychange", onVisibilityChange);
  }, []);

  useEffect(() => {
    if (!newestCursor || !pageVisible || awayFromNewest) {
      return;
    }

    const timer = setTimeout(() => markRead(), MARK_READ_DEBOUNCE_MS);
    return () => clearTimeout(timer);
  }, [newestCursor, markRead, pageVisible, awayFromNewest]);

  // The feed renders newest-last inside a column-reverse scroller, so "older"
  // is up. scrollTop is 0 at the *bottom* there and counts away from it —
  // negative in some engines, positive in others, hence the abs().
  function handleScroll(event: UIEvent<HTMLDivElement>) {
    const el = event.currentTarget;
    const distanceFromTop =
      el.scrollHeight - el.clientHeight - Math.abs(el.scrollTop);

    // Not after a failure: that would retry on every scroll event. The error
    // row carries the retry.
    if (distanceFromTop <= LOAD_MORE_THRESHOLD_PX && !pageError) {
      loadMore();
    }

    // Setting it on every scroll event rather than debouncing: React bails
    // out of a re-render when the value is unchanged, so the common case (a
    // scroll that does not cross the threshold) costs nothing.
    setAwayFromNewest(Math.abs(el.scrollTop) > JUMP_TO_NEWEST_THRESHOLD_PX);
  }

  // Paging used to fire only from a scroll event, so a feed too short to
  // scroll — a short page, or one that fits a tall window — never loaded the
  // older history it said it had. This keeps loading until the content fills
  // the scroller or the history runs out. Only once layout is real
  // (clientHeight > 0): a detached or unlaid-out scroller measures 0 by 0 and
  // would otherwise page through the whole history on its own.
  const loadMoreRef = useRef(loadMore);
  useEffect(() => {
    loadMoreRef.current = loadMore;
  });
  useEffect(() => {
    const el = scrollAreaRef.current;

    if (
      !el ||
      !hasMore ||
      pageFetching ||
      pageError ||
      el.clientHeight === 0 ||
      el.scrollHeight > el.clientHeight
    ) {
      return;
    }

    loadMoreRef.current();
  }, [messages, hasMore, pageFetching, pageError]);

  // Newest is scrollTop 0 in a column-reverse scroller — the same inversion
  // handleScroll works around, which is why this is not scrollHeight.
  function scrollToNewest() {
    // A plain assignment rather than scrollTo({behavior}). The animation is
    // CSS's job here — .scrollArea sets scroll-behavior, and turns it off
    // under prefers-reduced-motion, which is where this codebase already
    // handles that preference. Assigning scrollTop keeps this to the one DOM
    // property every environment implements.
    if (scrollAreaRef.current) {
      scrollAreaRef.current.scrollTop = 0;
    }
    // Set here as well as from the scroll handler: a smooth scroll reports its
    // arrival several frames later, and the button should go the moment it is
    // pressed rather than gliding away under the cursor.
    setAwayFromNewest(false);
  }

  const latestError = useLatestError(
    sendState.error,
    editState.error,
    deleteState.error,
  );

  async function handleSubmit(event?: FormEvent<HTMLFormElement>) {
    event?.preventDefault();

    const body = draft.trim();

    if (!body || body.length > MAX_CHAT_BODY_LENGTH || sendState.fetching) {
      return;
    }

    // A whisper addressed to nobody is refused by the domain anyway; catching
    // it here keeps the composer from clearing a draft that was never sent.
    if (
      channel.visibility === "WHISPER" &&
      channel.recipientUserIds.length === 0
    ) {
      return;
    }
    if (
      chosenChannel.visibility === "STORYTELLER" &&
      !canUseStorytellerChannel
    ) {
      return;
    }

    // Cleared optimistically so the next line can be typed immediately. The
    // message itself is NOT rendered optimistically: it arrives over the
    // subscription (and in this mutation's own response) within a round
    // trip, and a placeholder row would have to be reconciled against both.
    setDraft("");

    // Sending is an unambiguous "I am done reading back". Without this a
    // member who scrolled up to quote something posts into a feed they cannot
    // see, and the message looks like it never sent.
    scrollToNewest();

    const result = await sendChatMessage({
      input: {
        campaignId,
        body,
        visibility: channel.visibility,
        recipientUserIds:
          channel.visibility === "WHISPER"
            ? channel.recipientUserIds
            : undefined,
        // Sent at every visibility, including a whisper: the two axes are
        // independent, and a character can say something quietly.
        inCharacter,
      },
    });

    if (!result.data?.sendChatMessage) {
      // Put the text back rather than losing it to a failed send — the error
      // is rendered below, and the draft is the only copy the user has. The
      // composer may already hold the next line, typed while this one was in
      // flight; keep both, failed line first, rather than overwriting it.
      setDraft((current) => (current.trim() ? `${body}\n${current}` : body));
      // The channel may have been changed while it was in flight. Text meant
      // for a few must not come back addressed to everyone.
      if (channel.visibility !== "PARTY") {
        setChannel(channel);
      }
    }
  }

  function startEditing(messageId: string, body: string) {
    confirmDelete.cancel();
    setEditing({ messageId, draft: body });
  }

  function cancelEditing() {
    setEditing(null);
  }

  async function handleEditSubmit(messageId: string) {
    const body = editDraft.trim();

    if (!body || body.length > MAX_CHAT_BODY_LENGTH || editState.fetching) {
      return;
    }

    const result = await editChatMessage({ input: { messageId, body } });

    // Closed only on success — a rejected edit keeps the editor open with the
    // text still in it, which is the only copy of the correction the user has.
    // And only the editor that was saved: by now another message, or a further
    // change to this one, may be in it.
    if (result.data?.editChatMessage) {
      setEditing((current) =>
        current?.messageId === messageId && current.draft.trim() === body
          ? null
          : current,
      );
    }
  }

  function handleEditKeyDown(
    event: KeyboardEvent<HTMLTextAreaElement>,
    messageId: string,
  ) {
    // Same Enter/Shift+Enter split as the composer, plus Escape to abandon —
    // the convention for an inline editor everywhere else in this app.
    if (event.key === "Enter" && !event.shiftKey) {
      event.preventDefault();
      void handleEditSubmit(messageId);
    }

    if (event.key === "Escape") {
      event.preventDefault();
      cancelEditing();
    }
  }

  async function handleDelete(messageId: string) {
    if (deleteState.fetching) {
      return;
    }

    await deleteChatMessage({ messageId });

    confirmDelete.cancel();

    // A message being edited when it is retracted would otherwise leave an
    // editor open over a tombstone, and saving it would fail against the
    // server's "a deleted message cannot be edited".
    setEditing((current) =>
      current?.messageId === messageId ? null : current,
    );
  }

  function handleKeyDown(event: KeyboardEvent<HTMLTextAreaElement>) {
    // Enter sends, Shift+Enter breaks the line — the convention every chat
    // the user has ever used, and the reason this is a textarea rather than
    // an Input.
    if (event.key === "Enter" && !event.shiftKey) {
      event.preventDefault();
      void handleSubmit();
    }
  }

  // One error line for the three write paths. They are mutually exclusive in
  // practice — a member is sending, correcting or retracting, not two at once
  // — and three separate banners would push the feed around for no gain.
  const sendError = formatGraphQLError(latestError);
  const overLimit = draft.trim().length > MAX_CHAT_BODY_LENGTH;
  const missingRecipients =
    channel.visibility === "WHISPER" && channel.recipientUserIds.length === 0;
  // A writer demoted mid-session sees the picker fall back to Party, but a
  // draft typed for "Storyteller only" was written for that audience. Sending
  // it as-is would post it to the whole table, so the draft waits until the
  // channel is chosen again.
  const lostStorytellerChannel =
    chosenChannel.visibility === "STORYTELLER" && !canUseStorytellerChannel;

  return (
    <div className={styles.wrap}>
      {sendError ? <FormError>{sendError}</FormError> : null}

      <div className={styles.feedRegion}>
        <div
          ref={scrollAreaRef}
          data-testid="chat-scroll"
          className={styles.scrollArea}
          onScroll={handleScroll}
        >
          <ul
            className={cx(
              styles.feed,
              messages.length === 0 && styles.feedEmpty,
            )}
          >
            {messages.map((message) => {
              const isOwn = message.authorUserId === currentUserId;
              const isDeleted = message.deletedAt !== null;
              // Mirrors the server's rule exactly, and can afford to be this
              // short because of what the feed already guarantees: a message
              // the viewer may not read never reaches this list, so the
              // `canViewChatMessage` half of the server's check is already
              // satisfied by the row's presence. What remains is authorship
              // for an edit, and authorship-or-Storyteller for a retraction.
              // Editing is posting again: the server refuses it to a role
              // without SEND_CHAT_MESSAGE, so an author since demoted to
              // Observer isn't offered an Edit that can only fail.
              const canEdit = isOwn && !isDeleted && canSend;
              const canDelete = (isOwn || isWriter) && !isDeleted;
              const isEditing = editing?.messageId === message.id;
              const hasActions = canEdit || canDelete;
              const whisperedTo =
                message.visibility === "WHISPER"
                  ? describeWhisperRecipients(message.recipients)
                  : null;

              return (
                <li
                  key={message.id}
                  data-row-actions-host
                  className={cx(
                    styles.message,
                    isOwn && styles.own,
                    message.visibility === "STORYTELLER" && styles.storyteller,
                    message.visibility === "WHISPER" && styles.whisper,
                  )}
                >
                  {/* Everything the message says. Its own column, so the
                      action strip beside it is not inside the header setting
                      the header's height — see .message in the stylesheet. */}
                  <div className={styles.messageMain}>
                    <div className={styles.messageHeader}>
                      <span className={styles.author}>
                        {message.author?.user.displayName ?? "Unknown"}
                      </span>
                      {/* Spelled out rather than shown as a colour alone: several
                      shipped themes would fight an accent, and the failure
                      mode of a subtle treatment here is a Storyteller reading
                      a secret as party chat. */}
                      {message.visibility === "STORYTELLER" ? (
                        <span className={styles.channelTag}>Storyteller</span>
                      ) : null}
                      {whisperedTo ? (
                        /* Capped, with the whole list on the title — a header
                         that grows without bound is what pushed the
                         timestamp out of its own line (and the body out of
                         sight) on a whisper to the whole table. */
                        <span
                          className={styles.channelTag}
                          title={`whisper to ${whisperedTo.full}`}
                        >
                          whisper to {whisperedTo.label}
                        </span>
                      ) : null}
                      {/* Spelled out alongside the italics below, for the same
                        reason the channel is: typography on its own carries
                        nothing to a screen reader, and italics are the first
                        thing a dense feed stops making obvious. A retracted
                        message is in no register any more. */}
                      {message.inCharacter && !isDeleted ? (
                        <span className={styles.registerTag}>in character</span>
                      ) : null}
                      <span className={styles.timestamp}>
                        {formatTimeOfDay(message.createdAt)}
                      </span>
                      {/* Shown for an edit but not for a retraction — a tombstone
                      already says plainly what happened to it, and stacking
                      "edited" onto it would describe the wrong event. */}
                      {message.editedAt && !isDeleted ? (
                        <span className={styles.timestamp}>(edited)</span>
                      ) : null}
                    </div>

                    {isDeleted ? (
                      /* The row stays where it was rather than vanishing: its
                     neighbours keep their order, and everyone at the table
                     sees that something was withdrawn rather than quietly
                     finding one fewer line than they remember. */
                      <p className={cx(styles.body, styles.deleted)}>
                        Message deleted
                      </p>
                    ) : isEditing ? (
                      <div className={styles.editor}>
                        <Textarea
                          aria-label="Edit message"
                          className={styles.field}
                          autoFocus
                          invalid={
                            editDraft.trim().length > MAX_CHAT_BODY_LENGTH
                          }
                          rows={2}
                          value={editDraft}
                          onChange={(event) =>
                            setEditing({
                              messageId: message.id,
                              draft: event.target.value,
                            })
                          }
                          onKeyDown={(event) =>
                            handleEditKeyDown(event, message.id)
                          }
                        />
                        <div className={styles.editorActions}>
                          <Button
                            type="button"
                            variant="ghost"
                            onClick={cancelEditing}
                          >
                            Cancel
                          </Button>
                          <Button
                            type="button"
                            disabled={
                              editState.fetching ||
                              !editDraft.trim() ||
                              editDraft.trim().length > MAX_CHAT_BODY_LENGTH
                            }
                            onClick={() => void handleEditSubmit(message.id)}
                          >
                            Save
                          </Button>
                        </div>
                      </div>
                    ) : (
                      /* Rendered as text, never as markup: this is the one place
                     a member's raw input reaches every other member's screen.
                     JSX escapes it; keep it that way. */
                      <p
                        className={cx(
                          styles.body,
                          message.inCharacter && styles.inCharacter,
                        )}
                      >
                        {message.body}
                      </p>
                    )}
                  </div>

                  {hasActions ? (
                    <RowActions
                      className={styles.rowActions}
                      pinned={confirmDelete.isConfirming(message.id)}
                    >
                      {confirmDelete.isConfirming(message.id) ? (
                        <>
                          <IconButton
                            icon={Check}
                            label="Confirm delete of this message"
                            variant="danger"
                            disabled={deleteState.fetching}
                            onClick={() => handleDelete(message.id)}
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
                          {canEdit && !isEditing ? (
                            <IconButton
                              icon={Pencil}
                              label="Edit this message"
                              onClick={() =>
                                startEditing(message.id, message.body)
                              }
                            />
                          ) : null}
                          {canDelete ? (
                            <IconButton
                              icon={Trash2}
                              label="Delete this message"
                              onClick={() => confirmDelete.arm(message.id)}
                            />
                          ) : null}
                        </>
                      )}
                    </RowActions>
                  ) : null}
                </li>
              );
            })}

            {messages.length === 0 &&
            !pageError &&
            (pageFetching || !hasMore) ? (
              <li>
                <EmptyState>
                  {pageFetching ? "Loading…" : "No messages yet."}
                </EmptyState>
              </li>
            ) : null}

            {/* An explicit control as well as the scroll trigger: paging
                  from scroll alone strands history behind a feed that does
                  not scroll, and a long stretch the reader cannot see can
                  come back as an empty page that still has more behind it. */}
            {pageError && !pageFetching ? (
              <li className={styles.loadMore}>
                {/* Beside the feed, never instead of it: a page that failed
                      to load is no reason to hide the ones that did. */}
                <p className={styles.hint} role="alert">
                  {formatGraphQLError(pageError) ?? "Unable to load messages."}
                </p>
                <Button variant="ghost" onClick={loadMore}>
                  Try again
                </Button>
              </li>
            ) : hasMore && (messages.length > 0 || !pageFetching) ? (
              <li className={styles.loadMore}>
                {pageFetching ? (
                  <EmptyState>Loading more…</EmptyState>
                ) : (
                  <Button variant="ghost" onClick={loadMore}>
                    Load older messages
                  </Button>
                )}
              </li>
            ) : null}
          </ul>
        </div>

        {awayFromNewest ? (
          <IconButton
            icon={ArrowDown}
            label="Jump to newest messages"
            variant="secondary"
            className={styles.jumpToNewest}
            onClick={scrollToNewest}
          />
        ) : null}
      </div>

      {canSend ? (
        <form className={styles.composer} onSubmit={handleSubmit}>
          <div className={styles.composerControls}>
            <ChatChannelPicker
              members={members}
              currentUserId={currentUserId}
              role={role}
              value={channel}
              onChange={setChannel}
              disabled={sendState.fetching}
            />
            {/* Alongside the channel picker rather than inside it: the two are
                independent axes, and putting the register in the same control
                as the visibility would suggest picking one constrains the
                other. */}
            <Checkbox
              className={styles.register}
              checked={inCharacter}
              onChange={(event) => chooseRegister(event.target.checked)}
              disabled={sendState.fetching}
              label="In character"
            />
          </div>
          <div className={styles.composerRow}>
            <Textarea
              aria-label="Message"
              className={styles.field}
              // Over the limit is a real invalid state, and Textarea is what
              // owns saying so (aria-invalid + the danger ring) — the Send
              // button below is already disabled for it.
              invalid={overLimit}
              rows={2}
              placeholder="Say something…"
              value={draft}
              onChange={(event) => setDraft(event.target.value)}
              onKeyDown={handleKeyDown}
            />
            <div className={styles.composerSide}>
              {/* Trimmed, like the server's check: surrounding whitespace is
                  dropped on send and does not count against the limit. */}
              {draft.trim().length >= COUNTER_VISIBLE_FROM ? (
                <span
                  className={cx(styles.counter, overLimit && styles.overLimit)}
                >
                  {draft.trim().length}/{MAX_CHAT_BODY_LENGTH}
                </span>
              ) : null}
              <Button
                type="submit"
                disabled={
                  sendState.fetching ||
                  !draft.trim() ||
                  overLimit ||
                  missingRecipients ||
                  lostStorytellerChannel
                }
              >
                Send
              </Button>
            </div>
          </div>
          {lostStorytellerChannel ? (
            <p className={styles.hint} role="status">
              You can no longer post to Storyteller only, so this message will
              not be sent there.{" "}
              <Button variant="text" onClick={() => setChannel(PARTY_CHANNEL)}>
                Send to Party instead
              </Button>
            </p>
          ) : null}
        </form>
      ) : (
        <p className={styles.hint}>
          Observers can read the table's chat but not post to it.
        </p>
      )}
    </div>
  );
}
