import type {
  EntityFieldSchema,
  EntityFieldValue,
} from "@campaignos/plugin-sdk";

import { Input } from "../Input/Input";
import { Select } from "../Select/Select";
import { Textarea } from "../Textarea/Textarea";

export interface SchemaFieldProps {
  id: string;
  field: EntityFieldSchema;
  value: EntityFieldValue;
  disabled: boolean;
  onChange: (value: EntityFieldValue) => void;
  className?: string;
  // Only needed where the control has no associated <Label htmlFor> in the
  // surrounding markup (e.g. a sheet's current/max pairs, which show one
  // shared visible label for both inputs) — keeps the accessible name equal
  // to the field's full schema label even when the visible text is shared
  // or shortened.
  ariaLabel?: string;
}

// The one place an EntityFieldSchema's `type` picks a concrete input. It
// used to exist twice — once here-ish in the Lanternfall plugin, once in apps/web's
// schema-driven fallback form — and the copies had already diverged on
// whether a `string` field's `options` produced suggestions. `id` is the
// caller's to build (each form has its own DOM-id prefix); this component
// has no opinion about the entity or plugin it is rendering for, which is
// why the @campaignos/plugin-sdk edge is types-only.
export function SchemaField({
  id,
  field,
  value,
  disabled,
  onChange,
  className,
  ariaLabel,
}: SchemaFieldProps) {
  switch (field.type) {
    case "text":
      return (
        <Textarea
          id={id}
          className={className}
          aria-label={ariaLabel}
          value={typeof value === "string" ? value : ""}
          disabled={disabled}
          maxLength={field.maxLength}
          onChange={(event) => onChange(event.target.value)}
        />
      );
    case "number":
      return (
        <Input
          id={id}
          type="number"
          className={className}
          aria-label={ariaLabel}
          value={typeof value === "number" ? value : ""}
          disabled={disabled}
          min={field.min}
          max={field.max}
          // The schema has no integer flag, and the browser's default step
          // of 1 made a native form refuse "2.5" with its own bubble.
          step="any"
          onChange={(event) =>
            onChange(
              event.target.value === "" ? null : Number(event.target.value),
            )
          }
        />
      );
    case "boolean":
      return (
        <Input
          id={id}
          type="checkbox"
          className={className}
          aria-label={ariaLabel}
          checked={value === true}
          disabled={disabled}
          onChange={(event) => onChange(event.target.checked)}
        />
      );
    case "enum":
      return (
        <Select
          id={id}
          className={className}
          aria-label={ariaLabel}
          value={typeof value === "string" ? value : ""}
          disabled={disabled}
          // "—" is "no value". It used to send "", which no enum's options
          // include, so the server refused it and the field could never be
          // cleared once set; null is the one cleared value it accepts.
          onChange={(event) =>
            onChange(event.target.value === "" ? null : event.target.value)
          }
        >
          <option value="">—</option>
          {(field.options ?? []).map((option) => (
            <option key={option} value={option}>
              {option}
            </option>
          ))}
        </Select>
      );
    case "string":
    default: {
      // A "string" field with options is suggestions, not a closed set —
      // unlike "enum" (Select, options enforced), the Input's native
      // list/datalist pairing lets the user pick one of the presets or type
      // past it entirely when nothing on the list fits.
      const listId = field.options?.length ? `${id}-suggestions` : undefined;
      return (
        <>
          <Input
            id={id}
            type="text"
            list={listId}
            className={className}
            aria-label={ariaLabel}
            value={typeof value === "string" ? value : ""}
            disabled={disabled}
            maxLength={field.maxLength}
            onChange={(event) => onChange(event.target.value)}
          />
          {listId ? (
            <datalist id={listId}>
              {field.options!.map((option) => (
                <option key={option} value={option} />
              ))}
            </datalist>
          ) : null}
        </>
      );
    }
  }
}
