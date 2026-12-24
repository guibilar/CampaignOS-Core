import { useState } from "react";

import type { MapVisibility } from "../gql/graphql";
import { defaultFeatureVisibility } from "../lib/mapVisibility";

/**
 * A pin's or territory's visibility while its form is open.
 *
 * Creating starts from the default (defaultFeatureVisibility) and keeps
 * following it — linking a hidden location flips it to Storyteller only —
 * until the writer picks a value themselves, after which their choice stands.
 *
 * Editing starts from the saved value, but follows the same rule when the
 * writer relinks the feature: pointing a public pin at a location players
 * can't see flips it to Storyteller only, since the pin's name and position
 * would otherwise give that location away. Picking a value overrides it.
 */
export function useFeatureVisibility({
  saved,
  linkedEntityVisibility,
  linkChanged = false,
}: {
  /** The saved value in edit mode; undefined when creating. */
  saved: MapVisibility | null | undefined;
  linkedEntityVisibility: string | null | undefined;
  /** Edit mode only: whether the linked entity differs from the saved one. */
  linkChanged?: boolean;
}): [MapVisibility, (value: MapVisibility) => void] {
  const [chosen, setChosen] = useState<MapVisibility | null>(null);

  if (chosen) {
    return [chosen, setChosen];
  }

  const followed = defaultFeatureVisibility(linkedEntityVisibility);

  if (saved) {
    return [
      linkChanged && followed === "STORYTELLER" ? "STORYTELLER" : saved,
      setChosen,
    ];
  }

  return [followed, setChosen];
}
