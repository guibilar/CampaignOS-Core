import { noteDeleteWarning } from "../lib/noteDeleteWarning";
import { useMemo, useState } from "react";
import { useMutation } from "urql";
import { Paperclip, Pencil, Plus, Trash2 } from "lucide-react";
import {
  Badge,
  Button,
  EmptyState,
  FilePickerButton,
  FormActions,
  FormError,
  Icon,
  IconButton,
  Modal,
} from "@campaignos/ui";

import {
  DeleteAttachmentDocument,
  DeleteNoteDocument,
  UploadNoteAttachmentDocument,
} from "../gql/graphql";
import { useAllNote } from "../hooks/useAllNote";
import { useAddEditWindow } from "../hooks/useAddEditWindow";
import { canEditNoteRow, useCampaignRole } from "../hooks/useCampaignRole";
import { useOpenEntityWindow } from "../hooks/useOpenEntityWindow";
import { useOpenNoteWindow } from "../hooks/useOpenNoteWindow";
import { resolveUploadUrl } from "../lib/apiOrigin";
import { useDesktopWindows } from "../lib/DesktopWindowsContext";
import { formatBytes } from "../lib/formatBytes";
import { formatGraphQLError } from "../lib/graphqlError";
import { defaultNoteVisibility } from "../lib/noteVisibility";
import { windowQueryGate } from "./WindowQueryGate";
import { StaleNotice } from "./StaleNotice";
import {
  ACCEPTED_IMAGE_TYPES,
  MAX_IMAGE_UPLOAD_BYTES,
  OVERSIZE_IMAGE_MESSAGE,
} from "../lib/imageUploads";
import { formatDate } from "../lib/timestamps";
import { useLiveRefresh } from "../lib/LiveUpdatesContext";
import {
  useWindowChromeSync,
  useWindowTitleBarAction,
} from "../lib/WindowChromeContext";
import { NoteContent } from "./NoteContent";
import { NoteFormWindow } from "./NoteFormWindow";
import type { NoteRow } from "./NoteFormWindow";
import { SectionLabel } from "./SectionLabel";
import { useLatestError } from "../hooks/useLatestError";
import styles from "./NoteViewWindow.module.css";

// How long a burst of live changes is coalesced before one re-read.
const LIVE_REFRESH_DEBOUNCE_MS = 500;

const NOTE_RESOURCES = ["NOTE"] as const;
const ENTITY_RESOURCES = ["ENTITY"] as const;

const VISIBILITY_LABELS: Record<string, string> = {
  SHARED: "Shared",
  PRIVATE: "Private",
  TARGETED: "Handout",
};

export interface NoteViewWindowProps {
  noteId: string;
  campaignId: string;
}

// Read-first view of a single note — the wiki page half of the split the
// note UI now makes: this window renders, the note-form window edits. Both
// are real desktop windows, so a note can stay open for reference while its
// links are followed into other windows.
export function NoteViewWindow({ noteId, campaignId }: NoteViewWindowProps) {
  const { currentUserId, myRole, isWriter, canCreateNote } =
    useCampaignRole(campaignId);
  const [{ data, fetching, error }, reexecuteNote] = useAllNote({ noteId });

  const [uploadState, uploadAttachment] = useMutation(
    UploadNoteAttachmentDocument,
  );
  const [deleteAttachmentState, deleteAttachment] = useMutation(
    DeleteAttachmentDocument,
  );
  const [deleteState, deleteNote] = useMutation(DeleteNoteDocument);
  const [validationError, setValidationError] = useState<string | null>(null);
  const [confirmingDelete, setConfirmingDelete] = useState(false);

  const openEntityWindow = useOpenEntityWindow(campaignId);
  const openNoteWindow = useOpenNoteWindow(campaignId);
  const { closeWindow } = useDesktopWindows();
  const { openAddEditWindow } = useAddEditWindow({
    idPrefix: "note-form",
    width: 420,
    height: 520,
  });

  function refetch() {
    reexecuteNote({ requestPolicy: "network-only" });
  }

  // Narrowed to this note: the Explorer already re-reads the whole list, and
  // a window open on one note has no reason to re-read for another. A change
  // that names no id still lands here — see LiveRefreshOptions.id for why
  // that is the case this filter must not drop.
  const note = data?.note;
  // This window also renders other rows: the entities and notes this one
  // links to (their names, and whether this viewer may still see them) and
  // the notes linking back here, and its sub-notes. A change to any of those re-reads too,
  // narrowed to their ids. A change that names no id still matches (it may
  // be one of them, hidden from this viewer) — except an ENTITY one when the
  // note links to no entity, which cannot be. Players see a stream of those
  // in combat (writes to concealed combatants), so re-reads are also
  // coalesced: one per burst, not one per HP write.
  const watchedNoteIds = useMemo(
    () =>
      new Set([
        noteId,
        ...(note?.linkedNotes ?? []).map((row) => row.id),
        ...(note?.backlinks ?? []).map((row) => row.id),
        ...(note?.children ?? []).map((row) => row.id),
      ]),
    [noteId, note?.linkedNotes, note?.backlinks, note?.children],
  );
  const watchedEntityIds = useMemo(
    () => new Set((note?.linkedEntities ?? []).map((row) => row.id)),
    [note?.linkedEntities],
  );
  useLiveRefresh(NOTE_RESOURCES, refetch, {
    ids: watchedNoteIds,
    debounceMs: LIVE_REFRESH_DEBOUNCE_MS,
  });
  useLiveRefresh(ENTITY_RESOURCES, refetch, {
    ids: watchedEntityIds,
    unnamed: watchedEntityIds.size > 0,
    debounceMs: LIVE_REFRESH_DEBOUNCE_MS,
  });
  // Only a first load blocks the window; a background re-read keeps the note.
  useWindowChromeSync(fetching && !data, refetch);

  // Mirrors the API's own guard: players own only their own notes.
  const canModify = Boolean(
    note &&
    (isWriter || (myRole === "PLAYER" && note.authorId === currentUserId)),
  );
  // Filing a sub-note only needs *view* rights on the parent (the API's
  // requireViewableParent), so a player can annotate a Storyteller's shared
  // note without being able to edit it. Their sub-note defaults to PRIVATE.
  const canAddSubNote = canCreateNote;

  // deleteNote is a soft delete server-side (Note.deletedAt), which means the
  // schema's ON DELETE CASCADE on parentNoteId never fires — so NoteService
  // walks the subtree itself and takes every descendant (and their note
  // links) down with this one. Closing the window afterwards is part of the
  // action: what it was showing no longer exists.
  async function handleDelete() {
    const result = await deleteNote({ id: noteId });
    if (result.data?.deleteNote) {
      setConfirmingDelete(false);
      // The id useOpenNoteWindow assigns, which is what every surface that
      // opens a note keys on.
      closeWindow(`note:${noteId}`);
    }
  }

  // Titlebar rather than the footer that carries Edit, for the same reason
  // EntityWindow puts its copy there (see entityWindow/EntityTitleBarAction):
  // a window-level action shouldn't scroll away with a long note. Called
  // unconditionally because it's a hook — it sits above the early returns
  // below and is passed null when the action shouldn't show, same as
  // EventWindow. No noteViewWindow/NoteTitleBarAction wrapper: that file
  // earns itself by bundling three actions, and this is one.
  useWindowTitleBarAction(
    canModify ? (
      <IconButton
        icon={Trash2}
        label="Delete note"
        disabled={deleteState.fetching}
        onClick={() => setConfirmingDelete(true)}
      />
    ) : null,
  );

  function openEditWindow() {
    if (!note) {
      return;
    }
    const row: NoteRow = {
      id: note.id,
      authorId: note.authorId,
      title: note.title,
      content: note.content,
      visibility: note.visibility,
      recipientIds: note.recipientIds,
      updatedAt: note.updatedAt,
    };
    openAddEditWindow<NoteRow>(
      { mode: "edit", item: row },
      `Edit: ${note.title}`,
      (close) => (
        <NoteFormWindow
          campaignId={campaignId}
          mode={{ mode: "edit", item: row }}
          onSaved={refetch}
          onClose={close}
        />
      ),
    );
  }

  function openCreateSubNoteWindow() {
    if (!note) {
      return;
    }
    const seed = {
      mode: "create" as const,
      key: `child-${note.id}`,
      initial: {
        parentNoteId: note.id,
        visibility: defaultNoteVisibility({
          isWriter,
          parentVisibility: note.visibility,
        }),
      },
    };
    openAddEditWindow<NoteRow>(
      seed,
      `New Note under: ${note.title}`,
      (close) => (
        <NoteFormWindow
          campaignId={campaignId}
          mode={seed}
          onSaved={refetch}
          onClose={close}
        />
      ),
    );
  }

  function openLinkedEntity(entityId: string) {
    const entity = note?.linkedEntities.find((row) => row.id === entityId);
    if (!entity) {
      return;
    }
    openEntityWindow({
      id: entity.id,
      name: entity.name,
      type: entity.type,
      category: entity.category,
      description: entity.description,
      image: entity.image,
      color: entity.color,
      visibility: entity.visibility,
      hiddenFromGraph: entity.hiddenFromGraph,
    });
  }

  function openLinkedNote(targetId: string) {
    const target = [
      ...(note?.linkedNotes ?? []),
      ...(note?.backlinks ?? []),
    ].find((row) => row.id === targetId);
    // Only a note this note really links to (or is linked from). A
    // hand-written `#sf-link:note:<anything>` used to open whatever id it
    // named, which at best produced an error window.
    if (!target) {
      return;
    }
    openNoteWindow(targetId, target.title);
  }

  async function handleFileSelected(file: File) {
    if (file.size > MAX_IMAGE_UPLOAD_BYTES) {
      setValidationError(OVERSIZE_IMAGE_MESSAGE);
      return;
    }

    setValidationError(null);
    const result = await uploadAttachment({ noteId, file });
    if (result.data?.uploadNoteAttachment) {
      refetch();
    }
  }

  async function handleDeleteAttachment(id: string) {
    const result = await deleteAttachment({ id });
    if (result.data?.deleteAttachment) {
      refetch();
    }
  }
  const attachmentError = useLatestError(
    validationError ?? undefined,
    formatGraphQLError(uploadState.error),
    formatGraphQLError(deleteAttachmentState.error),
  );

  const gate = windowQueryGate({
    // Only the first load blanks the note. A re-read after an attachment
    // upload, or on a campaign-wide NOTE ping, keeps it on screen rather
    // than jumping a long note back to the top.
    fetching: fetching && !data,
    error,
    loaded: Boolean(data),
    noun: "note",
    errorNoun: "this note",
  });
  if (gate) {
    return gate;
  }

  if (!note) {
    return <EmptyState>This note is no longer available.</EmptyState>;
  }

  return (
    <article className={styles.wrap}>
      <StaleNotice error={error} noun="note" onRetry={refetch} />
      <header className={styles.header}>
        <h2 className={styles.title}>{note.title}</h2>
        <div className={styles.meta}>
          <Badge variant="neutral" size="sm">
            {VISIBILITY_LABELS[note.visibility] ?? note.visibility}
          </Badge>
          <span>Updated {formatDate(note.updatedAt)}</span>
        </div>
      </header>

      <NoteContent
        content={note.content}
        targets={{ entities: note.linkedEntities, notes: note.linkedNotes }}
        onOpenEntity={openLinkedEntity}
        onOpenNote={openLinkedNote}
      />

      {note.linkedEntities.length > 0 || note.linkedNotes.length > 0 ? (
        <section className={styles.section}>
          <SectionLabel as="h3" className={styles.sectionLabel}>
            Links out
          </SectionLabel>
          <div className={styles.chips}>
            {note.linkedEntities.map((entity) => (
              <Badge
                key={entity.id}
                as="button"
                onClick={() => openLinkedEntity(entity.id)}
              >
                {entity.name}
              </Badge>
            ))}
            {note.linkedNotes.map((linked) => (
              <Badge
                key={linked.id}
                as="button"
                onClick={() => openNoteWindow(linked.id, linked.title)}
              >
                {linked.title}
              </Badge>
            ))}
          </div>
        </section>
      ) : null}

      <section className={styles.section}>
        <SectionLabel as="h3" className={styles.sectionLabel}>
          Sub-notes · {note.children.length}
        </SectionLabel>
        {note.children.length === 0 ? (
          <EmptyState>No sub-notes.</EmptyState>
        ) : (
          <div className={styles.chips}>
            {note.children.map((child) => (
              <Badge
                key={child.id}
                as="button"
                onClick={() => openNoteWindow(child.id, child.title)}
              >
                {child.title}
              </Badge>
            ))}
          </div>
        )}
        {canAddSubNote ? (
          <Button
            type="button"
            variant="secondary"
            onClick={openCreateSubNoteWindow}
          >
            <Icon icon={Plus} size={15} aria-hidden="true" />
            Add sub-note
          </Button>
        ) : null}
      </section>

      {note.backlinks.length > 0 ? (
        <section className={styles.section}>
          <SectionLabel as="h3" className={styles.sectionLabel}>
            Referenced by · {note.backlinks.length}
          </SectionLabel>
          <div className={styles.chips}>
            {note.backlinks.map((backlink) => (
              <Badge
                key={backlink.id}
                as="button"
                onClick={() => openNoteWindow(backlink.id, backlink.title)}
              >
                {backlink.title}
              </Badge>
            ))}
          </div>
        </section>
      ) : null}

      <section className={styles.section}>
        <SectionLabel as="h3" className={styles.sectionLabel}>
          Attachments · {note.attachments.length}
        </SectionLabel>
        {attachmentError ? <FormError>{attachmentError}</FormError> : null}
        {note.attachments.length === 0 ? (
          <EmptyState>No attachments.</EmptyState>
        ) : (
          <ul className={styles.attachmentList}>
            {note.attachments.map((attachment) => (
              <li key={attachment.id} className={styles.attachmentRow}>
                <a
                  className={styles.attachmentLink}
                  href={resolveUploadUrl(attachment.url)}
                  target="_blank"
                  rel="noreferrer"
                >
                  <img
                    className={styles.thumbnail}
                    src={resolveUploadUrl(attachment.url)}
                    alt=""
                  />
                  <span className={styles.attachmentName}>
                    {attachment.fileName}
                  </span>
                  <span className={styles.attachmentSize}>
                    {formatBytes(attachment.sizeBytes)}
                  </span>
                </a>
                {canModify ? (
                  <IconButton
                    icon={Trash2}
                    label={`Delete attachment ${attachment.fileName}`}
                    disabled={deleteAttachmentState.fetching}
                    onClick={() => handleDeleteAttachment(attachment.id)}
                  />
                ) : null}
              </li>
            ))}
          </ul>
        )}
        {canModify ? (
          <FilePickerButton
            accept={ACCEPTED_IMAGE_TYPES}
            inputLabel="Attachment file"
            onFileSelected={handleFileSelected}
            disabled={uploadState.fetching}
          >
            <Icon icon={Paperclip} size={15} aria-hidden="true" />
            {uploadState.fetching ? "Uploading…" : "Attach image"}
          </FilePickerButton>
        ) : null}
      </section>

      {canModify ? (
        <div className={styles.footer}>
          <Button type="button" onClick={openEditWindow}>
            <Icon icon={Pencil} size={15} aria-hidden="true" />
            Edit note
          </Button>
        </div>
      ) : null}

      {/* Mounted only while confirming: a closed <dialog> keeps its contents
          in the document, so leaving it mounted would put a second copy of
          the note's title in the window at all times. Rendered here rather
          than inside the node registered above — that node lives in the
          Window's own chrome, and a <dialog> nested in it would be unmounted
          the moment the action re-registers mid-delete. */}
      {confirmingDelete ? (
        <Modal open onClose={() => setConfirmingDelete(false)}>
          <h2>Delete note</h2>
          <p>
            Delete <strong>{note.title}</strong>?
            {noteDeleteWarning(
              note.children.filter((child) =>
                canEditNoteRow(child, currentUserId, myRole),
              ).length,
            )}{" "}
            Notes that link to it lose the link.
          </p>
          {deleteState.error ? (
            <FormError>{formatGraphQLError(deleteState.error)}</FormError>
          ) : null}
          <FormActions>
            <Button
              type="button"
              variant="secondary"
              onClick={() => setConfirmingDelete(false)}
            >
              Cancel
            </Button>
            <Button
              type="button"
              variant="destructive"
              disabled={deleteState.fetching}
              onClick={handleDelete}
            >
              Delete
            </Button>
          </FormActions>
        </Modal>
      ) : null}
    </article>
  );
}
