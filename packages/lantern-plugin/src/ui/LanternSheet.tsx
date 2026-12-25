import { useEffect, useId, useRef, useState } from "react";
import type { EntityFieldValue } from "@campaignos/plugin-sdk";
import type { CharacterSheetSlotProps } from "@campaignos/plugin-sdk/ui";
import { Button, SchemaField } from "@campaignos/ui";
import { numberOf } from "../sheets/attributes";
import {
  LANTERN_ENTITY_EXTENSIONS,
  RELIC_ENTITY_TYPE,
} from "../sheets/entityExtensions";
import { SkillCheckControls } from "./SkillCheckControls";
import styles from "./lantern.module.css";

type Values = Record<string, EntityFieldValue>;

/** One sheet for every Lanternfall type: its fields come from the extension. */
export function LanternSheet({
  entityType,
  extensionValues,
  savedExtensionValues = extensionValues,
  isWriter,
  onSave,
  onSavePatch,
  onRollDice,
  onDirtyChange,
  onRegisterSave,
}: CharacterSheetSlotProps) {
  const id = useId();
  // Only what this person changed, so someone else's edit to another field
  // still shows, and survives the save.
  const [draft, setDraft] = useState<Values>({});
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const values = { ...extensionValues, ...draft };
  const isDirty = Object.keys(draft).length > 0;
  const fields =
    LANTERN_ENTITY_EXTENSIONS.find((e) => e.entityType === entityType)
      ?.fields ?? [];

  async function savePatch(patch: Values) {
    await (onSavePatch
      ? onSavePatch(patch)
      : onSave({ ...extensionValues, ...patch }));
  }

  async function save() {
    setSaving(true);
    setError(null);
    try {
      await savePatch(draft);
      setDraft({});
    } catch (cause) {
      setError("The sheet could not be saved.");
      throw cause;
    } finally {
      setSaving(false);
    }
  }

  const saveRef = useRef(save);
  useEffect(() => {
    saveRef.current = save;
  });
  useEffect(() => {
    onDirtyChange?.(isDirty);
  }, [isDirty, onDirtyChange]);
  // A sheet that goes away takes its draft with it.
  useEffect(() => () => onDirtyChange?.(false), [onDirtyChange]);
  useEffect(() => {
    onRegisterSave?.(isDirty ? () => saveRef.current() : null);
    return () => onRegisterSave?.(null);
  }, [isDirty, onRegisterSave]);

  return (
    <section aria-label={`${entityType} sheet`} className={styles.sheet}>
      <div className={styles.fields}>
        {fields.map((field) => (
          <div
            key={field.key}
            className={field.type === "text" ? styles.wide : undefined}
          >
            <label htmlFor={`${id}-${field.key}`}>{field.label}</label>
            <SchemaField
              id={`${id}-${field.key}`}
              field={field}
              value={values[field.key] ?? null}
              disabled={
                !isWriter ||
                saving ||
                (field.createOnly === true &&
                  (extensionValues[field.key] ?? null) !== null)
              }
              onChange={(value) =>
                setDraft((current) => ({ ...current, [field.key]: value }))
              }
            />
          </div>
        ))}
      </div>
      {error ? <p role="alert">{error}</p> : null}
      {isWriter ? (
        <Button
          disabled={!isDirty || saving}
          onClick={() => void save().catch(() => undefined)}
        >
          Save
        </Button>
      ) : null}
      {isWriter && entityType !== RELIC_ENTITY_TYPE ? (
        // The server checks a roll against the stored sheet, not the draft.
        <SkillCheckControls
          values={savedExtensionValues}
          onRollDice={onRollDice}
          // Without a direct save (the approval queue is on), Light can't be
          // paid at the moment of the roll, so it is not offered.
          onSpendLight={
            onSavePatch &&
            (() =>
              onSavePatch({
                light: Math.max(0, numberOf(savedExtensionValues.light) - 1),
              }))
          }
        />
      ) : null}
    </section>
  );
}
