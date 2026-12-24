import { useEffect, useRef, useState } from "react";
import { Trash2 } from "lucide-react";

import { cx } from "../../lib/cx";
import { Button } from "../Button/Button";
import { IconButton } from "../IconButton/IconButton";
import { Input } from "../Input/Input";
import { Select } from "../Select/Select";
import styles from "./TagListEditor.module.css";

export interface TagListEditorProps {
  // Catalog offered in the picker; whatever is already applied is filtered
  // out. An empty array hides the picker and leaves only free-text entry.
  suggestions: string[];
  tags: string[];
  onChange: (tags: string[]) => void;
  // Read-only mode: chips render, every editing control disappears.
  disabled?: boolean;
  emptyHint?: string;
  // What one of these tags *is*, singular-agnostic ("Immunities", "Trait") —
  // used to build the picker's and the custom field's accessible names.
  addLabel?: string;
  className?: string;
}

// Chip list + suggestion picker + free-text add: the catalog-vs-custom
// editor for any tag-shaped field. Extracted from the Lanternfall plugin's
// TagListField, which was fully generic but stranded inside one system's
// package (and borrowed another section's stylesheet for its classes).
export function TagListEditor({
  suggestions,
  tags,
  onChange,
  disabled = false,
  emptyHint,
  addLabel = "Tag",
  className,
}: TagListEditorProps) {
  // Case-insensitive throughout: "fire" typed next to the suggested "Fire" is
  // the same tag, not a second chip, and "Fire" stops being offered.
  const applied = new Set(tags.map((tag) => tag.toLocaleLowerCase()));
  const remaining = suggestions.filter(
    (option) => !applied.has(option.toLocaleLowerCase()),
  );
  const [pickedSuggestion, setSuggestionPick] = useState(remaining[0] ?? "");
  // The stored pick can fall out of `remaining` (the tag was applied some
  // other way, or the suggestions loaded after mount). A controlled
  // select whose value matches no option displays its first one, so "+ Add" has to
  // act on that same option rather than on the stale pick, or it silently
  // adds nothing while the picker shows a different choice.
  const suggestionPick = remaining.includes(pickedSuggestion)
    ? pickedSuggestion
    : (remaining[0] ?? "");
  const [customTag, setCustomTag] = useState("");

  function addTag(tag: string) {
    const trimmed = tag.trim();
    if (!trimmed || applied.has(trimmed.toLocaleLowerCase())) return;
    onChange([...tags, trimmed]);
  }

  // Removing a chip unmounts the focused remove button, and adding the last
  // suggestion unmounts the focused picker; either dropped focus to <body>.
  // The intended landing spot is recorded here and applied once the new
  // list has rendered: the neighbouring chip's remove button, else the
  // custom-tag field.
  const listRef = useRef<HTMLUListElement>(null);
  const customInputRef = useRef<HTMLInputElement>(null);
  const pendingFocusRef = useRef<number | "custom" | null>(null);

  useEffect(() => {
    const pending = pendingFocusRef.current;
    if (pending === null) {
      return;
    }
    pendingFocusRef.current = null;
    if (pending !== "custom") {
      const buttons =
        listRef.current?.querySelectorAll<HTMLButtonElement>("button");
      const target =
        buttons && buttons.length > 0
          ? buttons[Math.min(pending, buttons.length - 1)]
          : null;
      if (target) {
        target.focus();
        return;
      }
    }
    customInputRef.current?.focus();
  });

  function removeTag(tag: string) {
    pendingFocusRef.current = Math.max(tags.indexOf(tag), 0);
    onChange(tags.filter((candidate) => candidate !== tag));
  }

  return (
    <div className={cx(styles.wrap, className)}>
      <ul ref={listRef} className={styles.tagList}>
        {tags.map((tag) => (
          <li key={tag} className={styles.tag}>
            {tag}
            {!disabled ? (
              <IconButton
                icon={Trash2}
                label={`Remove ${tag}`}
                variant="danger"
                onClick={() => removeTag(tag)}
              />
            ) : null}
          </li>
        ))}
        {tags.length === 0 && emptyHint ? (
          <li className={styles.emptyHint}>{emptyHint}</li>
        ) : null}
      </ul>

      {!disabled ? (
        <div className={styles.addRow}>
          {remaining.length > 0 ? (
            <>
              <Select
                aria-label={`${addLabel} to add`}
                value={suggestionPick}
                onChange={(event) => setSuggestionPick(event.target.value)}
              >
                {remaining.map((option) => (
                  <option key={option} value={option}>
                    {option}
                  </option>
                ))}
              </Select>
              <Button
                type="button"
                onClick={() => {
                  if (remaining.length <= 1) {
                    // The picker and this button are about to disappear.
                    pendingFocusRef.current = "custom";
                  }
                  addTag(suggestionPick);
                  setSuggestionPick(
                    remaining.find((option) => option !== suggestionPick) ?? "",
                  );
                }}
              >
                + Add
              </Button>
            </>
          ) : null}
          <Input
            ref={customInputRef}
            aria-label={`Custom ${addLabel.toLowerCase()}`}
            placeholder="Custom…"
            className={styles.customTagInput}
            value={customTag}
            onChange={(event) => setCustomTag(event.target.value)}
            onKeyDown={(event) => {
              // An Enter that finishes an IME composition confirms the
              // composed text; adding then would save a half-typed tag.
              if (
                event.key === "Enter" &&
                !event.nativeEvent.isComposing &&
                event.keyCode !== 229
              ) {
                event.preventDefault();
                addTag(customTag);
                setCustomTag("");
              }
            }}
          />
          <Button
            type="button"
            variant="text"
            onClick={() => {
              addTag(customTag);
              setCustomTag("");
            }}
          >
            + Custom
          </Button>
        </div>
      ) : null}
    </div>
  );
}
