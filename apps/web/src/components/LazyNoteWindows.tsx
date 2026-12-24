import { lazy, Suspense } from "react";
import type { ComponentProps } from "react";

import { EmptyState } from "@campaignos/ui";

// NoteFormWindow/NoteViewWindow both import @uiw/react-md-editor directly
// (the edit surface and the read-only preview, respectively). They're
// reached eagerly from several always-loaded call sites — EntityWindow's
// "New note" action, the start menu's quick-create, and the dynamic-window
// restorer that rebuilds a persisted `note:{id}` window on reload — none of
// which are themselves lazy-loadable the way the Notes catalog window is
// (KAN-181). Lazy-loading the two note components at their source instead
// keeps the editor's bundle out of the main chunk regardless of which of
// those call sites renders them.
const NoteFormWindow = lazy(() =>
  import("./NoteFormWindow").then((m) => ({ default: m.NoteFormWindow })),
);
const NoteViewWindow = lazy(() =>
  import("./NoteViewWindow").then((m) => ({ default: m.NoteViewWindow })),
);

export function LazyNoteFormWindow(
  props: ComponentProps<typeof NoteFormWindow>,
) {
  return (
    <Suspense fallback={<EmptyState>Loading…</EmptyState>}>
      <NoteFormWindow {...props} />
    </Suspense>
  );
}

export function LazyNoteViewWindow(
  props: ComponentProps<typeof NoteViewWindow>,
) {
  return (
    <Suspense fallback={<EmptyState>Loading…</EmptyState>}>
      <NoteViewWindow {...props} />
    </Suspense>
  );
}
