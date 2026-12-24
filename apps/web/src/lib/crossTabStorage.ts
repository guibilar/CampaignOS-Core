import { useEffect, useRef } from "react";

/**
 * Calls `onChange` when another tab of this browser writes `key` in
 * localStorage. The `storage` event only fires in the *other* tabs, never the
 * one that wrote, so the handler is free to write the same key back without
 * starting a loop.
 *
 * Used for the workspace blobs a save sends whole (presets, the theme
 * override, Explorer preferences, recents): without it, a tab that never
 * touched one kept its stale copy in memory and sent that over the other
 * tab's change on its next edit.
 */
export function useCrossTabStorage(
  key: string,
  onChange: (newValue: string | null) => void,
): void {
  const onChangeRef = useRef(onChange);
  useEffect(() => {
    onChangeRef.current = onChange;
  }, [onChange]);

  useEffect(() => {
    function handleStorage(event: StorageEvent) {
      // key === null is localStorage.clear() — every key changed.
      if (event.key !== null && event.key !== key) {
        return;
      }
      try {
        if (event.storageArea && event.storageArea !== localStorage) {
          return;
        }
      } catch {
        return;
      }
      onChangeRef.current(event.key === null ? null : event.newValue);
    }
    window.addEventListener("storage", handleStorage);
    return () => window.removeEventListener("storage", handleStorage);
  }, [key]);
}
