import { useState } from "react";

/**
 * Of several actions sharing one error line, the error of the one that failed
 * last.
 *
 * urql keeps each mutation's error until that same mutation runs again, so
 * `a.error ?? b.error` kept showing a's old failure over b's new one. Once the
 * latest is cleared (its action was retried), an older one does not come back.
 */
export function useLatestError<TError>(
  ...errors: (TError | undefined)[]
): TError | undefined {
  const [seen, setSeen] = useState(errors);
  const [latest, setLatest] = useState(() => errors.findIndex(Boolean));

  if (errors.some((error, index) => error !== seen[index])) {
    setSeen(errors);
    const failed = errors.findIndex(
      (error, index) => error !== undefined && error !== seen[index],
    );
    if (failed !== -1) {
      setLatest(failed);
    }
  }

  return latest === -1 ? undefined : errors[latest];
}
