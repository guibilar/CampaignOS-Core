import type { FormEvent } from "react";
import { useId, useLayoutEffect, useRef, useState } from "react";
import { useClient, useMutation, useQuery } from "urql";
import MDEditor, { commands, MarkdownUtil } from "@uiw/react-md-editor";
import { NOTE_CHANGED_MESSAGE } from "@campaignos/domain";
import {
  Button,
  CancelSaveActions,
  Checkbox,
  Combobox,
  Form,
  FormError,
  FormField,
  Input,
  Select,
} from "@campaignos/ui";
import type { ComboboxOption } from "@campaignos/ui";

import {
  CampaignDocument,
  CreateNoteDocument,
  MeDocument,
  NoteDocument,
  UpdateNoteDocument,
} from "../gql/graphql";
import { useAllEntities } from "../hooks/useAllEntities";
import { useAllNotes } from "../hooks/useAllNotes";
import type {
  EntityCategory,
  EntityVisibility,
  NoteVisibility,
} from "../gql/graphql";
import { useColorScheme } from "../hooks/useColorScheme";
import { isWritingRole } from "../hooks/useCampaignRole";
import type { AddEditMode } from "../hooks/useAddEditWindow";
import { formatGraphQLError } from "../lib/graphqlError";
import { wikiLinkFor } from "../lib/noteLinks";
import { NoteContent } from "./NoteContent";
import {
  useWindowChromeSync,
  useWindowUnsavedChanges,
} from "../lib/WindowChromeContext";
import "./markdownEditorTheme.css";
import styles from "./NoteFormWindow.module.css";

// Wraps the selection (or just drops the caret) inside [[ ]] — the syntax
// that both links a note and relates it to an entity. The dropdowns above
// the editor insert a specific target; this is for typing one by name.
const WIKI_LINK_PREFIX = "[[";
const WIKI_LINK_SUFFIX = "]]";

const wikiLinkCommand: commands.ICommand = {
  name: "wikiLink",
  keyCommand: "wikiLink",
  prefix: WIKI_LINK_PREFIX,
  suffix: WIKI_LINK_SUFFIX,
  buttonProps: {
    "aria-label": "Insert a [[link]]",
    title: "Insert a [[link]]",
  },
  icon: <span className={styles.wikiLinkGlyph}>[[ ]]</span>,
  // Same selectWord/executeCommand dance the built-in bold and link
  // commands use — it is what leaves the caret between the brackets (or
  // wraps the current word) instead of after them.
  execute: (state, api) => {
    const range = MarkdownUtil.selectWord({
      text: state.text,
      selection: state.selection,
      prefix: WIKI_LINK_PREFIX,
      suffix: WIKI_LINK_SUFFIX,
    });
    const selected = api.setSelectionRange(range);
    MarkdownUtil.executeCommand({
      api,
      selectedText: selected.selectedText,
      selection: state.selection,
      prefix: WIKI_LINK_PREFIX,
      suffix: WIKI_LINK_SUFFIX,
    });
  },
};

// Trimmed from the stock GitHub-flavoured toolbar: no table/image/issue/
// comment (a note's images are attachments on the view window, not markdown
// URLs) and only the heading levels a campaign note actually uses.
const TOOLBAR_COMMANDS: commands.ICommand[] = [
  commands.bold,
  commands.italic,
  commands.strikethrough,
  commands.divider,
  commands.title2,
  commands.title3,
  commands.quote,
  commands.divider,
  commands.unorderedListCommand,
  commands.orderedListCommand,
  commands.checkedListCommand,
  commands.divider,
  commands.link,
  wikiLinkCommand,
  commands.code,
];

export interface NoteRow {
  id: string;
  authorId: string;
  title: string;
  content: string;
  visibility: NoteVisibility;
  recipientIds: string[];
  linkedEntities?: Array<{
    id: string;
    name: string;
    type: string;
    category: EntityCategory;
    description: string | null;
    image: string | null;
    color: string | null;
    visibility: EntityVisibility;
    hiddenFromGraph: boolean;
  }>;
  linkedNotes?: Array<{ id: string; title: string }>;
  backlinks?: Array<{ id: string; title: string }>;
  // Set when the note is filed under another note. Only ever supplied as a
  // create-mode seed — re-parenting an existing note is moveNote's job.
  parentNoteId?: string | null;
  // Filed under a parent the viewer can't see: parentNoteId reads null then,
  // but the note isn't at the root (Note.hasHiddenParent). Read by Explorer's
  // move, which would otherwise refuse "to the root" as a no-op.
  hasHiddenParent?: boolean;
  // ISO timestamps the `notes` query already returns. Optional because a
  // create-mode seed has neither; read by Explorer's date sorts.
  createdAt?: string;
  updatedAt?: string;
}

export interface NoteFormWindowProps {
  campaignId: string;
  mode: AddEditMode<NoteRow>;
  // Handed the note that was just written, so a caller that wants to act on
  // it — the quick-create flow opens it — doesn't have to refetch a list and
  // hunt for it. Callers that only refresh take no argument and ignore it.
  onSaved: (note: { id: string; title: string }) => void;
  onClose: () => void;
}

const VISIBILITY_OPTIONS: Array<{ value: NoteVisibility; label: string }> = [
  { value: "SHARED", label: "Shared with everyone" },
  { value: "PRIVATE", label: "Private (you and Storytellers)" },
  { value: "TARGETED", label: "Handout for specific players" },
];

function sameIds(a: string[], b: string[]): boolean {
  return a.length === b.length && a.every((id) => b.includes(id));
}

/**
 * Three-way merge of a handout's recipient list: the server's current list,
 * plus the recipients this editor added and minus the ones they removed, each
 * relative to the list they opened. Keeping the editor's whole list instead
 * re-added a recipient someone else had removed meanwhile, and dropped one
 * they had added.
 */
function mergeRecipientIds(
  baseline: string[],
  draft: string[],
  fresh: string[],
): string[] {
  const removed = new Set(baseline.filter((id) => !draft.includes(id)));
  const added = draft.filter((id) => !baseline.includes(id));
  const merged = fresh.filter((id) => !removed.has(id));
  for (const id of added) {
    if (!merged.includes(id)) {
      merged.push(id);
    }
  }
  return merged;
}

// The Add/Edit form content for a single note window — opened via
// useAddEditWindow instead of nesting a Modal inside the list window that
// used to own it (KAN-107). Runs as its own window, so it fetches
// Me/Campaign independently rather than receiving them as props.
export function NoteFormWindow({
  campaignId,
  mode,
  onSaved,
  onClose,
}: NoteFormWindowProps) {
  const colorScheme = useColorScheme();
  const [{ data: meData }] = useQuery({ query: MeDocument });
  const [{ data: campaignData }] = useQuery({
    query: CampaignDocument,
    variables: { id: campaignId },
  });
  const [{ data: entitiesData }] = useAllEntities({ campaignId });
  // Enough to link the notes a writer can actually see and name; the
  // picker below only offers the roots of the tree, not every descendant.
  const [{ data: notesData }] = useAllNotes({ campaignId });
  const [createState, createNote] = useMutation(CreateNoteDocument);
  const [updateState, updateNote] = useMutation(UpdateNoteDocument);

  // Forms have nothing to "refresh" — only the blocking loading state
  // applies while a save is in flight.
  useWindowChromeSync(createState.fetching || updateState.fetching);

  const initialNote = mode.mode === "edit" ? mode.item : null;
  // Create-mode seeds from a context that already knows part of the answer:
  // an entity's Notes tab pre-links the entity, a note's sub-note button
  // pre-sets the parent, and both pick the visibility the author's role
  // should default to (players default to PRIVATE — see openCreateWindow in
  // EntityWindow/NoteViewWindow).
  const seed = mode.mode === "create" ? mode.initial : undefined;
  // Per-instance ids: several note windows can be open at once (each edit
  // window is keyed by its note), and a fixed id made one window's "Link
  // entity…" read the caret of — and focus — another window's textarea.
  // The editor's textarea is still reached by id because MDEditor owns the
  // element; the id is just unique now.
  const idPrefix = useId();
  const titleId = `${idPrefix}-title`;
  const contentId = `${idPrefix}-content`;
  const visibilityId = `${idPrefix}-visibility`;
  const recipientsId = `${idPrefix}-recipients`;
  const initialTitle = initialNote?.title ?? seed?.title ?? "";
  const initialContent = initialNote?.content ?? seed?.content ?? "";
  const initialVisibility: NoteVisibility =
    initialNote?.visibility ?? seed?.visibility ?? "SHARED";
  const initialRecipientIds = initialNote?.recipientIds ?? [];
  const [title, setTitle] = useState(initialTitle);
  const [content, setContent] = useState(initialContent);
  const [visibility, setVisibility] =
    useState<NoteVisibility>(initialVisibility);
  const [recipientIds, setRecipientIds] =
    useState<string[]>(initialRecipientIds);
  // What this edit is relative to: the note as the form opened it, until
  // "Reload and keep my draft" moves it to the server's current copy. The
  // changed-field diff and expectedUpdatedAt both read from here, so a
  // reload turns a refused save into one that applies on top of the newer
  // version instead of making the author retype it.
  const [baseline, setBaseline] = useState<NoteRow | null>(initialNote);
  const [reloading, setReloading] = useState(false);
  const [reloadError, setReloadError] = useState<string | null>(null);
  // Set when a reload had to drop part of the draft, so the author is told
  // rather than finding out from what the note ends up saying.
  const [reloadNotice, setReloadNotice] = useState<string | null>(null);
  // The refused save's error, once a reload has rebased the draft past it.
  // urql keeps a mutation's last error until the next call, so without this
  // the banner (and the reload button) stayed up over a draft that would now
  // save cleanly.
  const [resolvedError, setResolvedError] = useState<unknown>(null);
  // The draft as it stands now. The reload awaits a network read, and the
  // author can keep typing meanwhile; deciding which fields follow the
  // server from the values captured when the click happened would replace
  // whatever they typed during the read.
  const draftRef = useRef({ title, content, visibility, recipientIds });
  useLayoutEffect(() => {
    draftRef.current = { title, content, visibility, recipientIds };
  });
  const client = useClient();

  // Escape and the title-bar X both close through the chrome, which only
  // asks first when the window reports unsaved work — without this, a long
  // note vanished on one stray Escape. Cancel still closes unprompted, as a
  // deliberate, labelled discard.
  useWindowUnsavedChanges(
    title !== (baseline?.title ?? initialTitle) ||
      content !== (baseline?.content ?? initialContent) ||
      visibility !== (baseline?.visibility ?? initialVisibility) ||
      !sameIds(recipientIds, baseline?.recipientIds ?? initialRecipientIds),
  );

  const currentUserId = meData?.me?.id;
  const members = campaignData?.campaign?.members ?? [];
  const myRole = members.find(
    (member) => member.userId === currentUserId,
  )?.role;
  const isWriter = isWritingRole(myRole);
  // TARGETED needs players to target: hidden from non-writers and from
  // scenario workspaces alike (the API rejects both anyway).
  const authorableOptions =
    isWriter && campaignData?.campaign?.kind !== "SCENARIO"
      ? VISIBILITY_OPTIONS
      : VISIBILITY_OPTIONS.filter((option) => option.value !== "TARGETED");
  // Keep the select renderable when editing a note whose current level the
  // role can't author (a player's note a Storyteller turned into a handout).
  const visibilityOptions = authorableOptions.some(
    (option) => option.value === visibility,
  )
    ? authorableOptions
    : [
        ...authorableOptions,
        ...VISIBILITY_OPTIONS.filter((option) => option.value === visibility),
      ];
  const recipientOptions = members.filter(
    (member) => member.userId !== currentUserId,
  );
  // Only recipients who are still members count. A handout's stored list can
  // name someone who has since left the campaign; that id has no checkbox to
  // untick, and sending it made every save fail ("must be members of the
  // campaign"). Until the roster loads, keep the list as is.
  //
  // Filtered against the roster, not against the checkboxes on offer: the
  // editor is never offered a checkbox for themselves, and filtering against
  // the options silently dropped a recipient who opened their own handout to
  // fix a typo (or, as its only recipient, left them unable to save at all).
  const membersLoaded = campaignData?.campaign != null;
  const isMember = (id: string) =>
    members.some((member) => member.userId === id);
  const effectiveRecipientIds = membersLoaded
    ? recipientIds.filter(isMember)
    : recipientIds;
  const editorIsRecipient =
    currentUserId != null && effectiveRecipientIds.includes(currentUserId);
  const missingRecipients =
    visibility === "TARGETED" && effectiveRecipientIds.length === 0;
  const entities = entitiesData?.entities ?? [];
  // A note can't link to itself. The picker now covers child notes too, not
  // just roots — a [[link]] to a filed note was always valid, it just wasn't
  // offered here.
  const linkableNotes = (notesData?.notes ?? []).filter(
    (note) => note.id !== initialNote?.id,
  );
  // Grouped by type, same as EntitySelectField's picker (KAN-157) — these
  // two Comboboxes are triggers, not fields with a persisted selection, so
  // they're driven with a constant value="" rather than component state
  // (see handleInsertEntityLink/handleInsertNoteLink above).
  const entityLinkOptions: ComboboxOption[] = entities
    .map((entity) => ({
      id: entity.id,
      label: entity.name,
      group: entity.type,
    }))
    .sort(
      (a, b) =>
        a.group.localeCompare(b.group) || a.label.localeCompare(b.label),
    );
  const noteLinkOptions: ComboboxOption[] = linkableNotes.map((note) => ({
    id: note.id,
    label: note.title,
  }));
  // What the preview pane resolves [[references]] against. The server does
  // the real resolution on save; this mirrors its rules against the same
  // campaign lists so the preview doesn't promise a link that won't stick.
  const linkTargets = { entities, notes: linkableNotes };
  // Except that the server resolves a note's [[Label]] links as its AUTHOR
  // (NoteService.resolveLinks), and these lists are the editor's. Editing
  // someone else's note, a name only you can see previews as a live link
  // that resolves to nothing once saved — so the preview says it's
  // approximate rather than promising.
  const previewIsApproximate =
    initialNote !== null &&
    currentUserId !== undefined &&
    initialNote.authorId !== currentUserId;

  function toggleRecipient(userId: string) {
    setRecipientIds((current) =>
      current.includes(userId)
        ? current.filter((id) => id !== userId)
        : [...current, userId],
    );
  }

  // Relating a note to an entity *is* writing a [[link]] to it: the API
  // parses the content on save and stores the NoteLink rows the entity's
  // Notes tab and the viewer's backlinks read back. So the picker writes
  // the link into the content rather than maintaining a separate field.
  function insertAtCaret(snippet: string) {
    const textarea = document.getElementById(
      contentId,
    ) as HTMLTextAreaElement | null;

    if (!textarea) {
      setContent((current) => (current ? `${current} ${snippet}` : snippet));
      return;
    }

    const start = textarea.selectionStart ?? content.length;
    const end = textarea.selectionEnd ?? start;
    setContent(content.slice(0, start) + snippet + content.slice(end));

    // Restore the caret after the inserted text once React has re-rendered
    // the textarea with the new value.
    requestAnimationFrame(() => {
      const caret = start + snippet.length;
      textarea.focus();
      textarea.setSelectionRange(caret, caret);
    });
  }

  // The Combobox below is a trigger, not a persistent field — its `value`
  // is always the constant "" from entityLinkOptions/noteLinkOptions
  // lookups below, so it never shows a "current selection", just resets to
  // the placeholder after each insert (same behaviour the old <select> got
  // for free by resetting event.target.value).
  function handleInsertEntityLink(entityId: string) {
    const entity = entities.find((row) => row.id === entityId);
    if (entity) {
      insertAtCaret(wikiLinkFor("entity", entity.name, entity.id));
    }
  }

  function handleInsertNoteLink(noteId: string) {
    const note = linkableNotes.find((row) => row.id === noteId);
    if (note) {
      insertAtCaret(wikiLinkFor("note", note.title, note.id));
    }
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (missingRecipients) {
      return;
    }

    const trimmedTitle = title.trim();

    if (!trimmedTitle) {
      return;
    }

    // Only send visibility/recipients when they changed: an author whose
    // role can't set the note's current level (e.g. a player renaming a note
    // a Storyteller turned into a handout) must still be able to save.
    // Compared with the stored list as it stands against the roster, so a
    // departed member alone doesn't make an untouched list look edited — that
    // would send recipientIds, which a Player may not do.
    const visibilityUnchanged =
      baseline != null &&
      visibility === baseline.visibility &&
      (visibility !== "TARGETED" ||
        sameIds(
          effectiveRecipientIds,
          membersLoaded
            ? baseline.recipientIds.filter(isMember)
            : baseline.recipientIds,
        ));
    const visibilityInput = visibilityUnchanged
      ? {}
      : {
          visibility,
          ...(visibility === "TARGETED"
            ? { recipientIds: effectiveRecipientIds }
            : {}),
        };

    if (mode.mode === "create") {
      const result = await createNote({
        input: {
          campaignId,
          title: trimmedTitle,
          content,
          ...(seed?.parentNoteId ? { parentNoteId: seed.parentNoteId } : {}),
          ...visibilityInput,
        },
      });
      if (result.data?.createNote) {
        onSaved(result.data.createNote);
        onClose();
      }
    } else if (baseline) {
      // Only what this editor changed, and conditional on the copy it opened:
      // a concurrent save by someone else is refused rather than silently
      // overwritten (see NOTE_CHANGED_MESSAGE).
      const result = await updateNote({
        input: {
          id: baseline.id,
          ...(trimmedTitle !== baseline.title ? { title: trimmedTitle } : {}),
          ...(content !== baseline.content ? { content } : {}),
          ...visibilityInput,
          ...(baseline.updatedAt
            ? { expectedUpdatedAt: baseline.updatedAt }
            : {}),
        },
      });
      if (result.data?.updateNote) {
        onSaved(result.data.updateNote);
        onClose();
      }
    }
  }

  const currentMutationError =
    mode.mode === "create" ? createState.error : updateState.error;
  const visibleMutationError =
    currentMutationError !== undefined && currentMutationError === resolvedError
      ? undefined
      : currentMutationError;
  const formError = formatGraphQLError(visibleMutationError);
  const staleCopy =
    mode.mode === "edit" &&
    visibleMutationError !== undefined &&
    visibleMutationError === updateState.error &&
    updateState.error?.graphQLErrors.some(
      (error) => error.message === NOTE_CHANGED_MESSAGE,
    ) === true;

  // Re-reads the note and rebases the draft on it. A field the author never
  // touched follows the server (so someone else's change isn't reverted by
  // the save); a field they edited keeps their text.
  async function reloadKeepingDraft() {
    if (!baseline) {
      return;
    }
    setReloading(true);
    setReloadError(null);
    setReloadNotice(null);
    const refusedError = updateState.error;
    const result = await client
      .query(
        NoteDocument,
        { id: baseline.id },
        { requestPolicy: "network-only" },
      )
      .toPromise();
    setReloading(false);
    const fresh = result.data?.note;
    if (!fresh) {
      setReloadError("Couldn't reload this note. It may have been deleted.");
      return;
    }
    const draft = draftRef.current;
    // Trimmed, as the save compares it: a title only padded with spaces is
    // not an edit, and must not keep the old text over someone else's.
    if (draft.title.trim() === baseline.title) setTitle(fresh.title);
    if (draft.content === baseline.content) setContent(fresh.content);
    const visibilityFollowsServer = draft.visibility === baseline.visibility;
    if (visibilityFollowsServer) setVisibility(fresh.visibility);
    const recipientsEdited = !sameIds(
      draft.recipientIds,
      baseline.recipientIds,
    );
    if (!recipientsEdited) {
      setRecipientIds(fresh.recipientIds);
    } else if (
      visibilityFollowsServer &&
      draft.visibility === "TARGETED" &&
      fresh.visibility !== "TARGETED"
    ) {
      // The author only edited who receives the handout; meanwhile someone
      // made it a non-targeted note, and the untouched visibility followed
      // them. Their recipient picks are kept in the form but no longer go
      // anywhere, which they must hear about before saving.
      setReloadNotice(
        "This note is no longer a targeted handout, so your recipient changes won't be saved. Set the visibility back to Targeted to keep them.",
      );
    } else {
      setRecipientIds(
        mergeRecipientIds(
          baseline.recipientIds,
          draft.recipientIds,
          fresh.recipientIds,
        ),
      );
      if (!sameIds(fresh.recipientIds, baseline.recipientIds)) {
        setReloadNotice(
          "Someone else changed who receives this handout. Your additions and removals were applied to their list — check the recipients before saving.",
        );
      }
    }
    setResolvedError(refusedError ?? null);
    setBaseline({
      ...baseline,
      title: fresh.title,
      content: fresh.content,
      visibility: fresh.visibility,
      recipientIds: fresh.recipientIds,
      updatedAt: fresh.updatedAt,
    });
  }

  return (
    <Form onSubmit={handleSubmit} className={styles.form}>
      <FormError>{reloadError ?? formError}</FormError>
      {reloadNotice ? (
        <p className={styles.hint} role="status">
          {reloadNotice}
        </p>
      ) : null}
      {staleCopy ? (
        <div className={styles.staleActions}>
          <Button
            variant="secondary"
            onClick={() => void reloadKeepingDraft()}
            disabled={reloading}
          >
            Reload and keep my draft
          </Button>
        </div>
      ) : null}
      <FormField label="Title" htmlFor={titleId}>
        <Input
          id={titleId}
          name="title"
          value={title}
          onChange={(event) => setTitle(event.target.value)}
          required
        />
      </FormField>
      <FormField
        label="Content"
        htmlFor={contentId}
        className={styles.contentField}
      >
        <div className={styles.linkBar}>
          <Combobox
            id={`${idPrefix}-link-entity`}
            className={styles.linkSelect}
            aria-label="Insert a link to an entity"
            value=""
            onChange={handleInsertEntityLink}
            options={entityLinkOptions}
            placeholder="Link entity…"
          />
          <Combobox
            id={`${idPrefix}-link-note`}
            className={styles.linkSelect}
            aria-label="Insert a link to another note"
            value=""
            onChange={handleInsertNoteLink}
            options={noteLinkOptions}
            placeholder="Link note…"
          />
          <span className={styles.hint}>
            Inserts a [[link]] — that's what relates this note to an entity.
          </span>
        </div>
        <div className={styles.editor}>
          <MDEditor
            value={content}
            onChange={(value) => setContent(value ?? "")}
            // Fills the field, which flexes to fill the window — a note
            // window the user drags taller gets a taller editor.
            height="100%"
            // Not "live": at this window's width a split pane leaves two
            // unusably narrow columns. The toolbar's toggle still reaches
            // the preview when it's wanted.
            preview="edit"
            data-color-mode={colorScheme}
            commands={TOOLBAR_COMMANDS}
            extraCommands={[commands.codeEdit, commands.codePreview]}
            components={{
              // The stock preview renders [[Foo]] as literal text. Reusing
              // NoteContent keeps what you see here identical to the note
              // window, resolved against the same campaign lists the link
              // pickers above already loaded.
              preview: (source) => (
                <>
                  {previewIsApproximate ? (
                    <p className={styles.hint} role="note">
                      Preview is approximate: links by name resolve as the
                      note&apos;s author sees the campaign when it&apos;s saved,
                      not as you do.
                    </p>
                  ) : null}
                  <NoteContent content={source} targets={linkTargets} />
                </>
              ),
            }}
            textareaProps={{
              id: contentId,
              placeholder:
                "Write your note… use [[ ]] to link an entity or another note.",
              spellCheck: true,
            }}
          />
        </div>
      </FormField>
      <FormField label="Visibility" htmlFor={visibilityId}>
        <Select
          id={visibilityId}
          className={styles.select}
          value={visibility}
          onChange={(event) =>
            setVisibility(event.target.value as NoteVisibility)
          }
        >
          {visibilityOptions.map((option) => (
            <option key={option.value} value={option.value}>
              {option.label}
            </option>
          ))}
        </Select>
      </FormField>
      {visibility === "TARGETED" ? (
        <FormField label="Recipients" htmlFor={recipientsId}>
          <div className={styles.recipientChecks} id={recipientsId}>
            {editorIsRecipient ? (
              // Shown, not offered: the editor can't hand a note to
              // themselves, but they are on this one and stay on it.
              <Checkbox label="You" checked disabled readOnly />
            ) : null}
            {recipientOptions.map((member) => (
              <Checkbox
                key={member.userId}
                label={member.user.displayName}
                checked={recipientIds.includes(member.userId)}
                onChange={() => toggleRecipient(member.userId)}
              />
            ))}
            {recipientOptions.length === 0 && !editorIsRecipient ? (
              <span className={styles.hint}>
                No other members to hand this out to.
              </span>
            ) : null}
          </div>
          {missingRecipients ? (
            <span className={styles.hint}>Select at least one recipient.</span>
          ) : null}
        </FormField>
      ) : null}
      <CancelSaveActions
        onCancel={onClose}
        busy={createState.fetching || updateState.fetching}
        saveDisabled={missingRecipients}
      />
    </Form>
  );
}
