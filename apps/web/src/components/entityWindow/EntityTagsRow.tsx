import { useRef, useState } from "react";
import type { FormEvent } from "react";
import { useMutation, useQuery } from "urql";
import { Plus, X } from "lucide-react";
import { Badge, Combobox, FormError, IconButton, Input } from "@campaignos/ui";

import {
  AddTagToEntityDocument,
  CampaignTagsDocument,
  RemoveTagFromEntityDocument,
} from "../../gql/graphql";
import { formatGraphQLError } from "../../lib/graphqlError";
import { useLatestError } from "../../hooks/useLatestError";
import styles from "../EntityWindow.module.css";

export interface EntityTag {
  id: string;
  name: string;
}

// Tags have existed server-side since the tags module landed (addTagToEntity
// / removeTagFromEntity / campaignTags) but had no UI at all — they were
// readable only as an input to the relationship graph's faction grouping.
// This is that missing UI: the entity's own chips, plus a writer-only adder.
//
// Adding is two controls rather than one because addTagToEntity takes a
// *name*, not an id — it creates the campaign tag if it doesn't exist yet.
// Combobox can only return an existing option's id, so it covers "reuse a
// tag this campaign already has" and the text field covers "coin a new one".
export function EntityTagsRow({
  entityId,
  campaignId,
  tags,
  isWriter,
  onChanged,
}: {
  entityId: string;
  campaignId: string;
  tags: EntityTag[];
  isWriter: boolean;
  onChanged: () => void;
}) {
  const [addState, addTag] = useMutation(AddTagToEntityDocument);
  const [removeState, removeTag] = useMutation(RemoveTagFromEntityDocument);
  const [newTagName, setNewTagName] = useState("");
  const [pickedTagId, setPickedTagId] = useState("");
  const [{ data: campaignTagsData }] = useQuery({
    query: CampaignTagsDocument,
    variables: { campaignId },
    // Only a writer can act on this list, so nobody else needs to fetch it.
    pause: !isWriter,
  });

  const attachedIds = new Set(tags.map((tag) => tag.id));
  const suggestions = (campaignTagsData?.campaignTags ?? [])
    .filter((tag) => !attachedIds.has(tag.id))
    .map((tag) => ({ id: tag.id, label: tag.name }));

  // Nothing here is `disabled` while a write is in flight — disabling the
  // control that was just used (the Add button, the tag input on Enter, a
  // chip's remove button) dropped focus to <body>, outside the window's
  // focus trap. The controls are aria-disabled instead and every write
  // refuses to start while another is running. A ref as well as the mutation
  // state, because the state only flips on the next render.
  const writingRef = useRef(false);
  const busy = addState.fetching || removeState.fetching;
  async function guarded<T>(write: () => Promise<T>): Promise<T | undefined> {
    if (writingRef.current || busy) {
      return undefined;
    }
    writingRef.current = true;
    try {
      return await write();
    } finally {
      writingRef.current = false;
    }
  }

  async function attach(name: string) {
    const trimmed = name.trim();
    if (!trimmed) {
      return;
    }
    const result = await guarded(() => addTag({ entityId, name: trimmed }));
    if (result?.data?.addTagToEntity) {
      setNewTagName("");
      setPickedTagId("");
      onChanged();
    }
  }

  async function handleAddNew(event: FormEvent) {
    event.preventDefault();
    await attach(newTagName);
  }

  async function handlePickExisting(tagId: string) {
    if (writingRef.current || busy) {
      return;
    }
    setPickedTagId(tagId);
    const picked = suggestions.find((option) => option.id === tagId);
    if (picked) {
      await attach(picked.label);
    }
  }

  async function handleRemove(tagId: string) {
    const result = await guarded(() => removeTag({ entityId, tagId }));
    if (result?.data?.removeTagFromEntity) {
      onChanged();
    }
  }

  const actionError = formatGraphQLError(
    useLatestError(addState.error, removeState.error),
  );

  if (!isWriter && tags.length === 0) {
    return null;
  }

  return (
    <div className={styles.tagsRow}>
      <ul className={styles.tagList}>
        {tags.map((tag) => (
          <li key={tag.id}>
            <Badge size="sm" className={styles.tagChip}>
              {tag.name}
              {isWriter ? (
                <IconButton
                  icon={X}
                  label={`Remove tag: ${tag.name}`}
                  variant="ghost"
                  size={11}
                  aria-disabled={busy || undefined}
                  onClick={() => handleRemove(tag.id)}
                />
              ) : null}
            </Badge>
          </li>
        ))}
      </ul>
      {isWriter ? (
        <form className={styles.tagAdd} onSubmit={handleAddNew}>
          {suggestions.length > 0 ? (
            <Combobox
              id={`entity-tag-picker-${entityId}`}
              aria-label="Add an existing tag"
              placeholder="Existing tag…"
              value={pickedTagId}
              options={suggestions}
              onChange={handlePickExisting}
            />
          ) : null}
          <div className={styles.tagNewRow}>
            <Input
              className={styles.tagNewInput}
              aria-label="New tag"
              placeholder="New tag…"
              value={newTagName}
              onChange={(event) => setNewTagName(event.target.value)}
            />
            <IconButton
              icon={Plus}
              label="Add tag"
              type="submit"
              aria-disabled={busy || !newTagName.trim() || undefined}
            />
          </div>
        </form>
      ) : null}
      {actionError ? <FormError>{actionError}</FormError> : null}
    </div>
  );
}
