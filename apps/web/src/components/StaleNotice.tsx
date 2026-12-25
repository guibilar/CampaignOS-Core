import type { CombinedError } from "urql";
import { Button, FormError } from "@campaignos/ui";

export interface StaleNoticeProps {
  // The read's error. Nothing renders without one, so callers pass it as is.
  error: CombinedError | undefined;
  // Fills "Couldn't refresh the {noun}." — e.g. "sessions", "timeline".
  noun: string;
  onRetry: () => void;
}

// The other half of windowQueryGate: a refresh failed, and what the window
// already held is still on screen under this line. Render it past the gate,
// where an error can only mean that.
export function StaleNotice({ error, noun, onRetry }: StaleNoticeProps) {
  if (!error) {
    return null;
  }

  return (
    <FormError>
      Couldn&apos;t refresh the {noun}. What you see may be out of date.{" "}
      <Button type="button" variant="text" onClick={onRetry}>
        Try again
      </Button>
    </FormError>
  );
}
