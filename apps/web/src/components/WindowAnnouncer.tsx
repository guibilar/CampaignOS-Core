import { useEffect, useRef, useState } from "react";
import { VisuallyHidden } from "@campaignos/ui";

import { announce, phasesOf } from "../lib/windowAnnouncements";
import type { PhaseMap } from "../lib/windowAnnouncements";
import type { LayoutMap } from "../hooks/useDesktopLayout";

export interface WindowAnnouncerProps {
  layout: LayoutMap;
  // Window id → title. Built by the page from the same catalog and dynamic
  // window entries the taskbar uses, so what's announced can't drift from
  // what's labelled on screen. Ids with no title (a layout entry whose window
  // isn't visible to this role) are skipped rather than announced by id.
  titles: Record<string, string>;
}

// Opening, closing, minimizing and maximizing a window are purely visual
// today: the board re-renders and nothing is said. This is the polite live
// region that narrates them.
export function WindowAnnouncer({ layout, titles }: WindowAnnouncerProps) {
  const [message, setMessage] = useState("");
  // Seeded on the first render with whatever is already open, so restoring a
  // saved layout on page load doesn't announce every window in it.
  const previousRef = useRef<PhaseMap | null>(null);
  const titlesRef = useRef(titles);
  useEffect(() => {
    titlesRef.current = titles;
  }, [titles]);

  useEffect(() => {
    const next = phasesOf(layout);
    const previous = previousRef.current;
    previousRef.current = next;
    if (!previous) {
      return;
    }

    const text = announce(previous, next, (id) => titlesRef.current[id]);
    if (!text) {
      return;
    }
    // A live region only speaks when its text actually changes, so the same
    // message twice in a row (minimize A, restore it, minimize it again) would
    // be announced once. Alternating a trailing space makes the second one a
    // different string without changing what's read out.
    setMessage((current) => (current === text ? `${text} ` : text));
  }, [layout]);

  return (
    <VisuallyHidden role="status" aria-live="polite">
      {message}
    </VisuallyHidden>
  );
}
