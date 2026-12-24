import { Button } from "@campaignos/ui";

import styles from "./ShellErrorFallback.module.css";

export interface ShellErrorFallbackProps {
  // "window" on the desktop shell (WindowChromeHost), "app" on mobile
  // (MobileAppScreen) — same fallback, each shell's own vocabulary.
  noun: "window" | "app";
  error: Error;
  onRetry: () => void;
}

// The ErrorBoundary fallback both shells put around window/app content —
// see the boundary comments at each call site for why the boundary exists.
export function ShellErrorFallback({
  noun,
  error,
  onRetry,
}: ShellErrorFallbackProps) {
  return (
    <div className={styles.error} data-noun={noun} role="alert">
      <p className={styles.title}>This {noun} couldn’t be displayed.</p>
      <p className={styles.detail}>{error.message}</p>
      <Button type="button" variant="secondary" onClick={onRetry}>
        Try again
      </Button>
    </div>
  );
}
