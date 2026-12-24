import { useEffect, useState } from "react";

/**
 * Whether the device's primary input is a finger.
 *
 * A hook rather than a CSS media query because some adaptations are
 * structural rather than cosmetic: TimelineWindow collapses a row's two
 * action buttons into one OverflowMenu on touch, and that is a different
 * element tree, not a different rule set. Anything that *is* only styling
 * stays in CSS — see the `(pointer: coarse)` blocks in the modules
 * themselves.
 *
 * Deliberately not useMediaQuery: that one calls window.matchMedia
 * unguarded, and jsdom has no matchMedia at all (see useColorScheme for the
 * same guard). Every component test would throw on mount. Falling back to
 * `false` also means the component tree under test is the mouse one, which
 * is what the existing assertions describe.
 */
export function useCoarsePointer(): boolean {
  const [isCoarse, setIsCoarse] = useState(() => {
    if (typeof window.matchMedia !== "function") {
      return false;
    }
    return window.matchMedia("(pointer: coarse)").matches;
  });

  useEffect(() => {
    if (typeof window.matchMedia !== "function") {
      return;
    }

    const query = window.matchMedia("(pointer: coarse)");
    const listener = () => setIsCoarse(query.matches);

    listener();
    query.addEventListener("change", listener);
    return () => query.removeEventListener("change", listener);
  }, []);

  return isCoarse;
}
