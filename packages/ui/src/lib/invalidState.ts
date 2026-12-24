import type { AriaAttributes } from "react";

/**
 * Whether a field should render as invalid. `invalid` is the component's own
 * prop; `aria-invalid` arrives when FormField wires a field to its error
 * message by cloning that attribute onto it. Styling only the first left a
 * field that a screen reader announced as invalid drawn as perfectly fine.
 */
export function isInvalidField(
  invalid: boolean | undefined,
  ariaInvalid: AriaAttributes["aria-invalid"],
): boolean {
  return Boolean(invalid) || ariaInvalid === true || ariaInvalid === "true";
}
