import { useEffect, useRef, useState } from "react";
import type { KeyboardEvent } from "react";
import { useMutation } from "urql";
import type { CombinedError } from "urql";
import { ImagePlus, Pencil, Trash2 } from "lucide-react";
import {
  Badge,
  Button,
  EmptyState,
  FormError,
  IconButton,
  ImageCropper,
  Input,
  Textarea,
  useFilePicker,
} from "@campaignos/ui";
import type { CropAspect } from "@campaignos/ui";

import {
  UpdateEntityDocument,
  UploadEntityImageDocument,
} from "../../gql/graphql";
import { useImageCropUpload } from "../../hooks/useImageCropUpload";
import { useOpenImageWindow } from "../../hooks/useOpenImageWindow";
import { resolveUploadUrl } from "../../lib/apiOrigin";
import { formatGraphQLError } from "../../lib/graphqlError";
import { ACCEPTED_IMAGE_TYPES } from "../../lib/imageUploads";
import { formatTimestamp } from "../../lib/timestamps";
import { CharacterSheetSection } from "./CharacterSheetSection";
import { EntityTagsRow } from "./EntityTagsRow";
import type { EntitySummary } from "./types";
import type { EntityDetails } from "./useEntityDetails";
import { useLatestError } from "../../hooks/useLatestError";
import styles from "../EntityWindow.module.css";
import { MAX_DESCRIPTION_LENGTH, MAX_NAME_LENGTH } from "../../lib/fieldLimits";

// Square by default because that's what the window actually renders — the
// portrait sits in a 160x160 box under `object-fit: cover` (see
// EntityWindow.module.css), so any other shape is cropped again by CSS. 3:4
// and free are offered for anyone framing for the full-size image window.
const PORTRAIT_ASPECT_OPTIONS: CropAspect[] = [1, 3 / 4, "free"];

// Someone else saved this field while the viewer's editor was open with
// changes of their own. `acknowledged` flips on the first Save after the
// notice appears, so overwriting their edit takes a second, deliberate one.
interface EditConflict {
  remote: string;
  acknowledged: boolean;
}

function EditConflictNotice({
  field,
  remote,
  acknowledged,
}: {
  field: "name" | "description";
  remote: string;
  acknowledged: boolean;
}) {
  const shown = remote.length > 120 ? `${remote.slice(0, 120)}…` : remote;
  return (
    <p className={styles.editConflict} role="status">
      Someone else changed the {field}
      {shown ? <> to “{shown}”</> : null} while you were editing.{" "}
      {acknowledged
        ? "Replace it with yours, or Cancel to keep theirs."
        : "Saving will replace their change — Cancel keeps it."}
    </p>
  );
}

export function OverviewTab({
  entity,
  campaignId,
  isWriter,
  isPcOwner,
  requireSheetApproval,
  hasCharacterSheet,
  details,
  detailsFetching,
  detailsError,
  detailsUnreadable = false,
  onRefreshDetails,
  onRenamed,
  onDraftDirtyChange,
  onSheetDirtyChange,
  onRegisterSheetSave,
}: {
  entity: EntitySummary;
  campaignId: string;
  isWriter: boolean;
  // The viewer is the owning player of this Player Character — grants the
  // writer-adjacent slice (description, portrait, sheet), never name/
  // visibility/tags.
  isPcOwner: boolean;
  requireSheetApproval: boolean;
  hasCharacterSheet: boolean;
  details: EntityDetails | null;
  detailsFetching: boolean;
  detailsError: CombinedError | undefined;
  // The viewer's own read of this entity was refused, and the window is
  // showing a Storyteller's force-opened snapshot instead (EntityWindow's
  // `revealed`). There are no details coming, so nothing here may wait on
  // them — in particular the sheet, which the push never carries.
  detailsUnreadable?: boolean;
  onRefreshDetails: () => void;
  onRenamed: (name: string) => void;
  onDraftDirtyChange: (dirty: boolean) => void;
  onSheetDirtyChange: (dirty: boolean) => void;
  onRegisterSheetSave: (save: (() => Promise<void>) | null) => void;
}) {
  const [uploadState, uploadEntityImage] = useMutation(
    UploadEntityImageDocument,
  );
  const [updateEntityState, updateEntity] = useMutation(UpdateEntityDocument);
  // The entity prop is a snapshot from whenever its window was opened, so a
  // freshly uploaded image is tracked locally rather than waiting on the
  // caller (the start menu's entity list) to refetch and pass a new prop.
  // Same reasoning for description, once editing was added: an in-session
  // save updates straight from the mutation response, not a fresh `entity`.
  const [image, setImage] = useState(entity.image ?? null);
  const [imageError, setImageError] = useState<string | null>(null);
  const [name, setName] = useState(entity.name);
  const [isEditingName, setIsEditingName] = useState(false);
  const [nameDraft, setNameDraft] = useState(entity.name);
  // What the name was when the editor opened. A remote rename that lands
  // while the draft still equals it is simply taken (the user hasn't typed
  // anything to lose); one that lands after they typed is a conflict.
  const [nameStart, setNameStart] = useState(entity.name);
  const [nameConflict, setNameConflict] = useState<EditConflict | null>(null);
  const [nameError, setNameError] = useState<string | null>(null);
  const [nameSaving, setNameSaving] = useState(false);
  const [description, setDescription] = useState(entity.description ?? null);
  const [isEditingDescription, setIsEditingDescription] = useState(false);
  const [descriptionDraft, setDescriptionDraft] = useState(
    entity.description ?? "",
  );
  const [descriptionStart, setDescriptionStart] = useState(
    entity.description ?? "",
  );
  const [descriptionConflict, setDescriptionConflict] =
    useState<EditConflict | null>(null);
  const [descriptionError, setDescriptionError] = useState<string | null>(null);
  const [descriptionSaving, setDescriptionSaving] = useState(false);
  // The same window (keyed by `entity:{id}`) can be reopened with a fresher
  // entity prop without unmounting — useDesktopWindowsController overwrites
  // the render function but React reconciles it onto the existing instance,
  // so a useState initializer alone would never see the new snapshot. This
  // resyncs local state during render whenever the prop itself actually
  // changes (React's documented pattern for adjusting state from a changed
  // prop — https://react.dev/learn/you-might-not-need-an-effect), without
  // clobbering an in-session upload/edit (those only update state directly
  // from a mutation response, not via a new `entity` prop).
  //
  // An open editor is never closed by that resync — a ping fires on every
  // write to this entity, and closing an editor discards what the user was
  // mid-way through typing. But it isn't frozen either: an untouched draft
  // follows the remote value, since saving it would only revert someone
  // else's edit; a touched one keeps the user's text and flags the conflict,
  // so the save that would overwrite the other edit is a deliberate one.
  const [prevEntity, setPrevEntity] = useState(entity);
  if (entity !== prevEntity) {
    setPrevEntity(entity);
    setImage(entity.image ?? null);
    setName(entity.name);
    const nextDescription = entity.description ?? "";
    setDescription(entity.description ?? null);

    if (!isEditingName) {
      setNameDraft(entity.name);
      setNameError(null);
    } else if (entity.name !== nameStart) {
      if (nameDraft === nameStart) {
        setNameDraft(entity.name);
        setNameStart(entity.name);
      } else if (entity.name !== nameDraft.trim()) {
        setNameConflict({ remote: entity.name, acknowledged: false });
      } else {
        // The other edit landed on exactly what is being typed.
        setNameConflict(null);
      }
    } else {
      // The remote value went back to where this edit started: saving now
      // overwrites nobody, so the warning would only be noise.
      setNameConflict(null);
    }

    if (!isEditingDescription) {
      setDescriptionDraft(nextDescription);
    } else if (nextDescription !== descriptionStart) {
      if (descriptionDraft === descriptionStart) {
        setDescriptionDraft(nextDescription);
        setDescriptionStart(nextDescription);
      } else if (nextDescription !== descriptionDraft.trim()) {
        setDescriptionConflict({
          remote: nextDescription,
          acknowledged: false,
        });
      } else {
        setDescriptionConflict(null);
      }
    } else {
      setDescriptionConflict(null);
    }
  }
  // Save and Cancel unmount the control that has focus; without somewhere
  // to put it, focus fell to <body>, outside the window's focus trap.
  const nameTriggerRef = useRef<HTMLButtonElement>(null);
  const descriptionTriggerRef = useRef<HTMLButtonElement>(null);
  // A ref, not state: it is consumed by the commit that closes the editor,
  // and setting state from that effect would only cost a second render.
  const returnFocusToRef = useRef<"name" | "description" | null>(null);
  function setReturnFocusTo(target: "name" | "description") {
    returnFocusToRef.current = target;
  }
  useEffect(() => {
    const target = returnFocusToRef.current;
    if (target === "name" && !isEditingName) {
      returnFocusToRef.current = null;
      nameTriggerRef.current?.focus();
    } else if (target === "description" && !isEditingDescription) {
      returnFocusToRef.current = null;
      descriptionTriggerRef.current?.focus();
    }
  }, [isEditingName, isEditingDescription]);
  // A picked file goes through the crop editor before it is uploaded; the
  // hook owns that step and hands back the file to send.
  const portraitUpload = useImageCropUpload({
    aspect: 1,
    aspectOptions: PORTRAIT_ASPECT_OPTIONS,
    onUpload: handleUpload,
  });
  // Triggered from an IconButton overlaid on the portrait rather than a
  // Button, so this uses the hook directly instead of FilePickerButton.
  const imagePicker = useFilePicker({
    accept: ACCEPTED_IMAGE_TYPES,
    onFileSelected: portraitUpload.pickFile,
  });
  const openImageWindow = useOpenImageWindow();

  // The close guard used to cover only a plugin character sheet, so a
  // half-typed rename or a rewritten description was thrown away without a
  // word when the window was closed. An open editor whose draft still equals
  // the saved value isn't dirty — there is nothing to lose by closing it.
  const draftDirty =
    (isEditingName && nameDraft !== name) ||
    (isEditingDescription && descriptionDraft !== (description ?? ""));
  useEffect(() => {
    onDraftDirtyChange(draftDirty);
    return () => onDraftDirtyChange(false);
  }, [draftDirty, onDraftDirtyChange]);

  async function handleUpload(file: File) {
    const result = await uploadEntityImage({ entityId: entity.id, file });
    if (result.data?.uploadEntityImage) {
      setImage(result.data.uploadEntityImage.image ?? null);
    }
  }

  async function handleRemoveImage() {
    setImageError(null);
    const result = await updateEntity({
      input: { id: entity.id, image: null },
    });
    if (result.data?.updateEntity) {
      setImage(null);
    } else {
      setImageError(
        formatGraphQLError(result.error) ?? "Couldn't remove the picture.",
      );
    }
  }

  function openPortraitWindow() {
    if (!image) {
      return;
    }
    // campaignId is passed so the window offers the Storyteller's "Show to
    // players" action — which shows the portrait alone, without naming the
    // entity it belongs to.
    openImageWindow({
      key: `entity-${entity.id}`,
      title: `${name} — Image`,
      path: image,
      alt: `${name} portrait`,
      campaignId,
    });
  }

  function startEditingName() {
    setNameDraft(name);
    setNameStart(name);
    setNameConflict(null);
    setNameError(null);
    setIsEditingName(true);
  }

  function closeNameEditor() {
    setNameDraft(name);
    setNameConflict(null);
    setNameError(null);
    setIsEditingName(false);
    setReturnFocusTo("name");
  }

  async function handleSaveName() {
    // Enter in the field doesn't go through the Save button, so the in-flight
    // guard has to live here rather than on the button.
    if (nameSaving) {
      return;
    }
    const trimmed = nameDraft.trim();
    // Mirrors Entity.rename's own rule (packages/domain) — checked
    // client-side first so an empty name never round-trips to the server
    // just to bounce back with the same message.
    if (!trimmed) {
      setNameError("Name cannot be empty.");
      return;
    }
    // The first Save after someone else's rename only acknowledges it; the
    // notice says what saving will replace, and the next Save does it.
    if (nameConflict && !nameConflict.acknowledged) {
      setNameConflict({ ...nameConflict, acknowledged: true });
      return;
    }
    setNameError(null);
    setNameSaving(true);
    const result = await updateEntity({
      input: { id: entity.id, name: trimmed },
    });
    setNameSaving(false);
    if (result.data?.updateEntity) {
      setName(result.data.updateEntity.name);
      closeNameEditor();
      // The window's titlebar was still showing the old name — it comes from
      // the openWindow call that created the window and had no reason to
      // change until now.
      onRenamed(result.data.updateEntity.name);
    } else {
      setNameError(
        formatGraphQLError(result.error) ?? "Couldn't rename the entity.",
      );
    }
  }

  function handleNameKeyDown(event: KeyboardEvent<HTMLInputElement>) {
    // Enter/Escape while an IME is composing confirm or cancel the
    // conversion, not the edit: saving there submitted a half-composed name.
    if (event.nativeEvent.isComposing || event.keyCode === 229) {
      return;
    }
    if (event.key === "Enter") {
      event.preventDefault();
      void handleSaveName();
    } else if (event.key === "Escape") {
      event.preventDefault();
      closeNameEditor();
    }
  }

  function startEditingDescription() {
    setDescriptionDraft(description ?? "");
    setDescriptionStart(description ?? "");
    setDescriptionConflict(null);
    setDescriptionError(null);
    setIsEditingDescription(true);
  }

  function closeDescriptionEditor() {
    setDescriptionDraft(description ?? "");
    setDescriptionConflict(null);
    setDescriptionError(null);
    setIsEditingDescription(false);
    setReturnFocusTo("description");
  }

  // Escape cancels the edit, as it does in the name field. Left alone it
  // bubbled up to the window, whose Escape-closes behaviour shut the whole
  // window (behind an unsaved-changes prompt at best). Enter stays a newline.
  function handleDescriptionKeyDown(event: KeyboardEvent<HTMLTextAreaElement>) {
    if (event.nativeEvent.isComposing || event.keyCode === 229) {
      return;
    }
    if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      closeDescriptionEditor();
    }
  }

  async function handleSaveDescription() {
    if (descriptionSaving) {
      return;
    }
    if (descriptionConflict && !descriptionConflict.acknowledged) {
      setDescriptionConflict({ ...descriptionConflict, acknowledged: true });
      return;
    }
    const trimmed = descriptionDraft.trim();
    setDescriptionError(null);
    setDescriptionSaving(true);
    const result = await updateEntity({
      input: { id: entity.id, description: trimmed || null },
    });
    setDescriptionSaving(false);
    if (result.data?.updateEntity) {
      setDescription(result.data.updateEntity.description ?? null);
      setIsEditingDescription(false);
      setDescriptionConflict(null);
      setReturnFocusTo("description");
    } else {
      // Stay in edit mode (with the typed draft intact) so the error is
      // visible right where the user can retry, rather than silently
      // closing and surfacing it somewhere less obvious.
      setDescriptionError(
        formatGraphQLError(result.error) ?? "Couldn't save the description.",
      );
    }
  }

  const actionError = useLatestError(
    portraitUpload.error ?? undefined,
    formatGraphQLError(uploadState.error),
    imageError ?? undefined,
  );
  // A PC's owning player edits their character's prose and portrait the way
  // a writer does; name, visibility and tags stay writer-only.
  const canEditProse = isWriter || isPcOwner;
  // Server-side the sheet is redacted to {} for anyone canViewSheet denies —
  // hide the section instead of rendering an all-blank sheet. While details
  // are still loading, keep the section (its own loading state shows) —
  // unless no details are coming at all: a revealed snapshot the viewer
  // cannot read showed a player "Unable to load sheet." under a pushed
  // Storyteller-only NPC.
  const canViewSheet = details?.canViewSheet ?? !detailsUnreadable;

  return (
    <div className={styles.overview}>
      <div className={styles.overviewMain}>
        <div className={styles.portraitWrap}>
          {image ? (
            <button
              type="button"
              className={styles.portraitButton}
              onClick={openPortraitWindow}
              aria-label={`View full image for ${name}`}
            >
              <img
                className={styles.portrait}
                src={resolveUploadUrl(image)}
                alt={`${name} portrait`}
              />
            </button>
          ) : (
            <div className={styles.portraitPlaceholder} aria-hidden="true" />
          )}
          {canEditProse ? (
            // A small always-visible corner chip, not a hover-reveal overlay
            // — two different hover-based designs both turned out flaky (a
            // bottom strip that closed mid-approach, then a full-image cover
            // that also silently ate every click meant for "view image",
            // since an opacity:0 layer still intercepts pointer events
            // unless pointer-events is explicitly turned off). Occupying
            // only a small corner sidesteps both problems at once: nothing
            // to time/hover right, and the rest of the image stays clickable.
            <div className={styles.portraitActionsChip}>
              <input {...imagePicker.inputProps} />
              {portraitUpload.cropperProps ? (
                <ImageCropper
                  {...portraitUpload.cropperProps}
                  busy={uploadState.fetching}
                />
              ) : null}
              <IconButton
                icon={ImagePlus}
                label={image ? "Replace Picture" : "Upload Picture"}
                variant="ghost"
                size={13}
                className={styles.portraitActionsChipButton}
                disabled={uploadState.fetching}
                onClick={imagePicker.open}
              />
              {/* Writers only: an owning player may upload a portrait
                  (uploadEntityImage resolves the owner as an actor), but
                  clearing one goes through updateEntity, whose owner path
                  accepts only description and extensionValues — so for
                  them this button could only ever fail. */}
              {image && isWriter ? (
                <IconButton
                  icon={Trash2}
                  label="Remove"
                  variant="ghost"
                  size={13}
                  className={styles.portraitActionsChipButton}
                  disabled={updateEntityState.fetching}
                  onClick={handleRemoveImage}
                />
              ) : null}
            </div>
          ) : null}
        </div>
        <div className={styles.identityRow}>
          <span className={styles.type}>{entity.type}</span>
          <Badge size="sm">{details?.visibility ?? entity.visibility}</Badge>
        </div>
        {isEditingName ? (
          <div className={styles.nameEdit}>
            <Input
              aria-label="Name"
              value={nameDraft}
              onChange={(event) => setNameDraft(event.target.value)}
              onKeyDown={handleNameKeyDown}
              maxLength={MAX_NAME_LENGTH}
              autoFocus
            />
            <div className={styles.nameEditActions}>
              <Button
                type="button"
                variant="secondary"
                onClick={closeNameEditor}
              >
                Cancel
              </Button>
              {/* aria-disabled, not disabled: disabling the focused button
                  drops focus to <body> mid-save. */}
              <Button
                type="button"
                aria-disabled={nameSaving || undefined}
                onClick={() => void handleSaveName()}
              >
                {nameConflict?.acknowledged ? "Replace" : "Save"}
              </Button>
            </div>
            {nameConflict ? (
              <EditConflictNotice
                field="name"
                remote={nameConflict.remote}
                acknowledged={nameConflict.acknowledged}
              />
            ) : null}
            {nameError ? <FormError>{nameError}</FormError> : null}
          </div>
        ) : (
          <div className={styles.nameRow}>
            <h2 className={styles.name}>{name}</h2>
            {isWriter ? (
              <IconButton
                ref={nameTriggerRef}
                icon={Pencil}
                label="Edit name"
                variant="ghost"
                size={13}
                className={styles.nameEditTrigger}
                onClick={startEditingName}
              />
            ) : null}
          </div>
        )}
        {isEditingDescription ? null : (
          // Plain block (not flex) so the paragraph stays in normal flow —
          // a flex/grid wrapper here would make CSS float-wrap treat the
          // whole row as one rigid box (narrowed for its full height) instead
          // of letting each line reclaim full width once past the portrait's
          // bottom edge. The edit trigger is taken out of flow via absolute
          // positioning instead, so it can't affect that.
          <div className={styles.descriptionRow}>
            {description ? (
              <p className={styles.description}>{description}</p>
            ) : (
              <EmptyState>No description yet.</EmptyState>
            )}
            {canEditProse ? (
              <IconButton
                ref={descriptionTriggerRef}
                icon={Pencil}
                label="Edit description"
                variant="ghost"
                size={13}
                className={styles.descriptionEditTrigger}
                onClick={startEditingDescription}
              />
            ) : null}
          </div>
        )}
      </div>
      {isEditingDescription ? (
        <div className={styles.descriptionEdit}>
          <Textarea
            aria-label="Description"
            rows={5}
            value={descriptionDraft}
            onChange={(event) => setDescriptionDraft(event.target.value)}
            onKeyDown={handleDescriptionKeyDown}
            maxLength={MAX_DESCRIPTION_LENGTH}
            autoFocus
          />
          <div className={styles.descriptionEditActions}>
            <Button
              type="button"
              variant="secondary"
              onClick={closeDescriptionEditor}
            >
              Cancel
            </Button>
            <Button
              type="button"
              aria-disabled={descriptionSaving || undefined}
              onClick={() => void handleSaveDescription()}
            >
              {descriptionConflict?.acknowledged ? "Replace" : "Save"}
            </Button>
          </div>
          {descriptionConflict ? (
            <EditConflictNotice
              field="description"
              remote={descriptionConflict.remote}
              acknowledged={descriptionConflict.acknowledged}
            />
          ) : null}
          {descriptionError ? <FormError>{descriptionError}</FormError> : null}
        </div>
      ) : null}
      {actionError ? <FormError>{actionError}</FormError> : null}
      <EntityTagsRow
        entityId={entity.id}
        campaignId={campaignId}
        tags={details?.tags ?? []}
        isWriter={isWriter}
        onChanged={onRefreshDetails}
      />
      {details ? (
        <p className={styles.metaLine}>
          {details.ownerMember ? (
            <span>Owner: {details.ownerMember.user.displayName}</span>
          ) : null}
          <span>Created {formatTimestamp(details.createdAt)}</span>
          <span>Edited {formatTimestamp(details.updatedAt)}</span>
        </p>
      ) : null}
      {hasCharacterSheet && canViewSheet ? (
        <div className={styles.characterSheetSection}>
          <CharacterSheetSection
            entity={entity}
            campaignId={campaignId}
            isWriter={isWriter}
            isPcOwner={isPcOwner}
            requireSheetApproval={requireSheetApproval}
            details={details}
            detailsFetching={detailsFetching}
            detailsError={detailsError}
            onRefreshDetails={onRefreshDetails}
            onDirtyChange={onSheetDirtyChange}
            onRegisterSave={onRegisterSheetSave}
          />
        </div>
      ) : null}
    </div>
  );
}
