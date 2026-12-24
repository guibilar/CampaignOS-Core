import { useEffect, useState } from "react";

/**
 * Trails `value` by `delayMs`, resetting the clock on every change.
 *
 * For search-as-you-type, which is the only caller so far: running a query per
 * keystroke sends "q", "qu", "qui"… and every one of those is five full-text
 * scans server-side, four of which are answers nobody will read. Waiting for a
 * pause in typing costs the delay and saves the rest.
 *
 * Note what this does *not* do: cancel the request in flight. urql discards
 * the response for superseded variables on its own, so a slow answer to "qui"
 * cannot overwrite a fast one to "quicksilver" — this only stops the request
 * being made.
 */
export function useDebouncedValue<T>(value: T, delayMs: number): T {
  const [debounced, setDebounced] = useState(value);

  useEffect(() => {
    const timer = setTimeout(() => setDebounced(value), delayMs);
    return () => clearTimeout(timer);
  }, [value, delayMs]);

  return debounced;
}
