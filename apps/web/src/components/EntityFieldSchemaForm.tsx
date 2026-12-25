import { useEffect, useId, useRef, useState } from "react";
import type { FormEvent } from "react";
import {
  Button,
  Form,
  FormActions,
  FormError,
  FormField,
  SchemaField,
} from "@campaignos/ui";
import type {
  EntityFieldSchema,
  EntityFieldValue,
} from "@campaignos/plugin-sdk";
import { isLockedCreateOnly, validateSchemaDraft } from "../lib/schemaDraft";
import styles from "./EntityFieldSchemaForm.module.css";

// The fallback renderer for a plugin that declares an EntityExtension but no
// ./ui CHARACTER_SHEET registration — a generic form driven entirely by the
// schema, so a plugin's field list and this component never drift out of
// sync. Not exercised by Lanternfall (which ships a purpose-built CharacterSheet),
// but required so a schema-only plugin still gets a usable, editable sheet.
export interface EntityFieldSchemaFormProps {
  fields: EntityFieldSchema[];
  values: Record<string, EntityFieldValue>;
  isWriter: boolean;
  saving: boolean;
  error?: string | null;
  onSave: (values: Record<string, EntityFieldValue>) => Promise<void>;
  // The same two hooks a plugin sheet gets (CharacterSheetSlotProps): the
  // window's close guard and its titlebar Save both read through them.
  onDirtyChange?: (dirty: boolean) => void;
  onRegisterSave?: (save: (() => Promise<void>) | null) => void;
}

function sameValues(
  a: Record<string, EntityFieldValue>,
  b: Record<string, EntityFieldValue>,
): boolean {
  const keys = new Set([...Object.keys(a), ...Object.keys(b)]);
  for (const key of keys) {
    if ((a[key] ?? null) !== (b[key] ?? null)) {
      return false;
    }
  }
  return true;
}

// Exported for EntityFormWindow, which renders a type's `createOnly` fields
// on the create form and needs the same schema-to-control mapping — the
// mapping itself is ui's SchemaField (there is exactly one of it); this
// wrapper only owns the id scheme.
export function FieldControl({
  field,
  value,
  disabled,
  idPrefix = "entity-field",
  onChange,
}: {
  field: EntityFieldSchema;
  value: EntityFieldValue;
  disabled: boolean;
  // Two of these forms can be on screen at once (an entity window and the
  // New Entity window), and a duplicated id breaks the <label for> pairing
  // of whichever one renders second.
  idPrefix?: string;
  onChange: (value: EntityFieldValue) => void;
}) {
  return (
    <SchemaField
      id={`${idPrefix}-${field.key}`}
      field={field}
      value={value}
      disabled={disabled}
      onChange={onChange}
    />
  );
}

export function EntityFieldSchemaForm({
  fields,
  values,
  isWriter,
  saving,
  error,
  onSave,
  onDirtyChange,
  onRegisterSave,
}: EntityFieldSchemaFormProps) {
  const [draft, setDraft] = useState(values);
  // Two different things: what the draft is compared with, and which `values`
  // this form has already taken in. After a save the baseline is the saved
  // draft while `values` is still the pre-save sheet — with one state for
  // both, that mismatch read as "new values arrived" and put the old ones back.
  const [baseline, setBaseline] = useState(values);
  const [seenValues, setSeenValues] = useState(values);
  // The window re-reads the entity on any campaign-wide note, event or map
  // ping, and the values object is new every time — so this resync used to
  // throw away an edit in progress whenever anyone did anything. An edited
  // draft is kept; an untouched one follows the new values.
  const dirty = !sameValues(draft, baseline);
  if (values !== seenValues) {
    setSeenValues(values);
    setBaseline(values);
    if (!dirty) {
      setDraft(values);
    }
  }
  useEffect(() => {
    onDirtyChange?.(dirty);
  }, [dirty, onDirtyChange]);
  useEffect(() => () => onDirtyChange?.(false), [onDirtyChange]);
  // Per-instance ids: two entity windows' fallback forms can be open at
  // once, and a fixed id paired each label with the other window's control.
  const idPrefix = `${useId()}-entity-field`;

  // A rejected onSave (an approval submission the server refused, say) used
  // to escape as an unhandled rejection, and the approval path's failure was
  // never shown — the caller's `error` only reflects a direct save.
  const [submitError, setSubmitError] = useState<string | null>(null);

  function setField(key: string, value: EntityFieldValue) {
    setDraft((current) => ({ ...current, [key]: value }));
  }

  async function save() {
    setSubmitError(null);
    const problem = validateSchemaDraft(fields, draft);
    if (problem) {
      setSubmitError(problem);
      return;
    }
    try {
      // Always the full draft map — same wholesale-replace contract as
      // Entity.setExtensionValues.
      await onSave(draft);
      // Saved: the draft is now what the server holds, so it stops counting
      // as dirty without waiting for the re-read.
      setBaseline(draft);
    } catch (caught) {
      setSubmitError(
        caught instanceof Error && caught.message
          ? caught.message
          : "Couldn't save the sheet.",
      );
    }
  }

  async function handleSubmit(event: FormEvent) {
    event.preventDefault();
    await save();
  }

  // Latest-closure ref so the registered handler always saves the current
  // draft, without re-registering on every keystroke.
  const saveRef = useRef(save);
  useEffect(() => {
    saveRef.current = save;
  });
  useEffect(() => {
    if (!onRegisterSave) {
      return;
    }
    onRegisterSave(() => saveRef.current());
    return () => onRegisterSave(null);
  }, [onRegisterSave]);

  return (
    <Form onSubmit={handleSubmit}>
      <div className={styles.grid}>
        {fields.map((field) => (
          <FormField
            key={field.key}
            label={field.label}
            htmlFor={`${idPrefix}-${field.key}`}
          >
            <FieldControl
              field={field}
              idPrefix={idPrefix}
              value={draft[field.key] ?? null}
              disabled={
                !isWriter || isLockedCreateOnly(field, values[field.key])
              }
              onChange={(value) => setField(field.key, value)}
            />
          </FormField>
        ))}
      </div>
      {isWriter ? (
        <FormActions>
          <FormError>{submitError ?? error}</FormError>
          <Button type="submit" disabled={saving}>
            {saving ? "Saving…" : "Save"}
          </Button>
        </FormActions>
      ) : null}
    </Form>
  );
}
