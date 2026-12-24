import { useAddEditWindow } from "./useAddEditWindow";
import { useOpenEntityWindow } from "./useOpenEntityWindow";
import { useOpenNoteWindow } from "./useOpenNoteWindow";
import { EntityFormWindow } from "../components/EntityFormWindow";
import { LazyNoteFormWindow } from "../components/LazyNoteWindows";
import type { NoteRow } from "../components/NoteFormWindow";
import type { EntitySummary } from "../components/EntityWindow";
import type { EntityCategory, NoteVisibility } from "../gql/graphql";

export interface CreateEntityOptions {
  category?: EntityCategory;
  type?: string;
}

export interface QuickCreateOptions {
  // Lets a caller that lists entities itself (the start menu, the command
  // palette) refetch after a create; callers that don't, don't pass it.
  onEntityCreated?: () => void;
}

// "New Entity" / "New Note" are offered from three places — the start menu,
// the desktop's right-click menu, and the command palette — and all three
// used to carry their own copy of this window-opening code. The window ids
// (`entity-form`, `note-form`) are shared on purpose: asking for a new note
// twice reuses the one draft window rather than stacking two.
export function useQuickCreateWindows(
  campaignId: string,
  { onEntityCreated }: QuickCreateOptions = {},
) {
  const openEntityWindow = useOpenEntityWindow(campaignId);
  const openNoteWindow = useOpenNoteWindow(campaignId);
  const { openAddEditWindow: openEntityFormWindow } = useAddEditWindow({
    idPrefix: "entity-form",
    // Roomier than the 380x460 it opened at before the form was regrouped
    // (KAN-108's original guess): at this width the window's own container
    // query puts Type and Visibility side by side instead of stacking every
    // field. Anyone who has opened this window before keeps their saved
    // geometry — useDesktopLayout only falls back to these the first time.
    width: 480,
    height: 680,
  });
  const { openAddEditWindow: openNoteFormWindow } = useAddEditWindow({
    idPrefix: "note-form",
    width: 420,
    height: 520,
  });

  function openCreateEntityWindow(options: CreateEntityOptions = {}) {
    const { category, type } = options;
    // A folder-scoped create (Explorer's "New entity here") must not collide
    // with a plain blank create, or a create from a different folder —
    // each distinct seed gets its own window per useAddEditWindow's `key`.
    const key =
      category || type ? [category, type].filter(Boolean).join(":") : undefined;

    openEntityFormWindow<EntitySummary>(
      { mode: "create", key },
      "New Entity",
      (close) => (
        <EntityFormWindow
          campaignId={campaignId}
          onCreated={(entity) => {
            onEntityCreated?.();
            // Closing before opening, not after: useOpenEntityWindow spaces
            // successive windows by the number of open ones, and the form is
            // about to stop being one. It matters more than cascade spacing
            // on a phone, where MobileAppScreen shows only whichever window
            // is topmost — the entity's has to be unambiguously it.
            //
            // Creating an entity used to end here, with the form vanishing
            // and the entity nowhere on screen; every other route to an
            // entity opens its window, so this one does too.
            close();
            openEntityWindow(entity);
          }}
          onClose={close}
          initialCategory={category}
          initialType={type}
        />
      ),
    );
  }

  // `visibility` seeds the form's default. A Player's quick-created note
  // starts PRIVATE (as Explorer's create does), not SHARED — the form's
  // default would otherwise publish their first draft to the whole table.
  function openCreateNoteWindow(options: { visibility?: NoteVisibility } = {}) {
    const seed = {
      mode: "create" as const,
      ...(options.visibility
        ? { initial: { visibility: options.visibility } }
        : {}),
    };
    openNoteFormWindow<NoteRow>(seed, "New Note", (close) => (
      <LazyNoteFormWindow
        campaignId={campaignId}
        mode={seed}
        // Opens the note itself. This used to open the Notes app so the new
        // note would show up in its list; with that app retired into
        // Explorer there is no list to land in, and landing on the note is
        // the better answer anyway — it is what creating an entity does
        // right above, and what the palette does when you pick a note.
        // Closing first for the same reason the entity flow does: the note's
        // window has to be unambiguously topmost on a phone.
        onSaved={(note) => {
          close();
          openNoteWindow(note.id, note.title);
        }}
        onClose={close}
      />
    ));
  }

  return { openCreateEntityWindow, openCreateNoteWindow };
}
