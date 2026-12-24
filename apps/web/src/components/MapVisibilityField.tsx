import { FormField, Select } from "@campaignos/ui";

import type { MapVisibility } from "../gql/graphql";
import { MAP_VISIBILITY_OPTIONS } from "../lib/mapVisibility";

export interface MapVisibilityFieldProps {
  id: string;
  value: MapVisibility;
  onChange: (value: MapVisibility) => void;
  /**
   * Whether the map this feature sits on is hidden. A PUBLIC feature on a
   * hidden map gets a hint saying it appears once the map is revealed.
   */
  mapIsHidden?: boolean;
}

export function MapVisibilityField({
  id,
  value,
  onChange,
  mapIsHidden = false,
}: MapVisibilityFieldProps) {
  const showHint = mapIsHidden && value === "PUBLIC";

  return (
    <FormField label="Visibility" htmlFor={id}>
      <Select
        id={id}
        name="visibility"
        value={value}
        onChange={(event) => onChange(event.target.value as MapVisibility)}
        aria-describedby={showHint ? `${id}-hint` : undefined}
      >
        {MAP_VISIBILITY_OPTIONS.map(([option, label]) => (
          <option key={option} value={option}>
            {label}
          </option>
        ))}
      </Select>
      {showHint ? (
        <small id={`${id}-hint`}>
          This map is Storyteller only, so players won&apos;t see this until the
          map is made public.
        </small>
      ) : null}
    </FormField>
  );
}
