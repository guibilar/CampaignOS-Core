import { useCallback, useState } from "react";
import { Plus } from "lucide-react";
import {
  Button,
  EmptyState,
  Icon,
  RowButton,
  SearchInput,
} from "@campaignos/ui";

import { useAddEditWindow } from "../../hooks/useAddEditWindow";
import { useAllEntityBacklinks } from "../../hooks/useAllEntityBacklinks";
import { useCampaignRole } from "../../hooks/useCampaignRole";
import { useOpenNoteWindow } from "../../hooks/useOpenNoteWindow";
import { scoreMatch } from "../../lib/commandScore";
import { windowQueryGate } from "../WindowQueryGate";
import { StaleNotice } from "../StaleNotice";
import { notePreview, wikiLinkFor } from "../../lib/noteLinks";
import { defaultNoteVisibility } from "../../lib/noteVisibility";
import { formatRelativeTimestamp } from "../../lib/timestamps";
import { LazyNoteFormWindow } from "../LazyNoteWindows";
import type { NoteRow } from "../NoteFormWindow";
import { useReportTabChrome } from "./tabChromeSync";
import type { ReportTabChrome } from "./tabChromeSync";
import type { EntitySummary } from "./types";
import styles from "../EntityWindow.module.css";

// Row count past which the list gets its own filter field — same threshold
// the Relationships tab uses.
const FILTER_THRESHOLD = 8;

// Every note that references this entity through a `[[link]]` — the
// entity's side of the same NoteLink rows the note viewer reads. There is
// no separate "attach note to entity" association: writing the link in a
// note's body is what puts it here.
export function NotesTab({
  campaignId,
  entity,
  onReportChrome,
}: {
  campaignId: string;
  entity: EntitySummary;
  onReportChrome: ReportTabChrome;
}) {
  const openNoteWindow = useOpenNoteWindow(campaignId);
  const { openAddEditWindow } = useAddEditWindow({
    idPrefix: "note-form",
    width: 420,
    height: 520,
  });

  const { isWriter, canCreateNote } = useCampaignRole(campaignId);
  const [query, setQuery] = useState("");
  const [{ data, fetching, error }, reexecute] = useAllEntityBacklinks({
    entityId: entity.id,
  });

  const refetch = useCallback(() => {
    reexecute({ requestPolicy: "network-only" });
  }, [reexecute]);

  useReportTabChrome(onReportChrome, fetching && !data, refetch);

  // A note seeded from a hidden entity carries its name and id in the body,
  // so it starts PRIVATE rather than in front of every Player.
  const defaultVisibility = defaultNoteVisibility({
    isWriter,
    entityVisibility: entity.visibility,
  });

  function openCreateWindow() {
    openAddEditWindow<NoteRow>(
      {
        mode: "create",
        // Keyed by entity so a note started about one entity isn't
        // discarded by starting another about a second.
        key: `entity-${entity.id}`,
        initial: {
          // The link *is* the association — seeding it is what puts the new
          // note in this tab the moment it's saved.
          content: `${wikiLinkFor("entity", entity.name, entity.id)}\n\n`,
          visibility: defaultVisibility,
        },
      },
      `New Note · ${entity.name}`,
      (close) => (
        <LazyNoteFormWindow
          campaignId={campaignId}
          mode={{
            mode: "create",
            key: `entity-${entity.id}`,
            initial: {
              content: `${wikiLinkFor("entity", entity.name, entity.id)}\n\n`,
              visibility: defaultVisibility,
            },
          }}
          onSaved={refetch}
          onClose={close}
        />
      ),
    );
  }

  const gate = windowQueryGate({
    // Only the first load blanks the tab. A background re-read (every
    // campaign-wide NOTE/RELATIONSHIP ping) keeps the rows on screen, so a
    // filter being typed into, an open confirm dialog and the scroll
    // position all survive it — same gate as the Rolls and Timeline tabs.
    fetching: fetching && !data,
    error,
    loaded: Boolean(data),
    noun: "notes",
  });
  if (gate) {
    return gate;
  }

  const notes = data?.entity?.backlinks ?? [];
  const showFilter = notes.length > FILTER_THRESHOLD;
  const trimmedQuery = query.trim();
  const visibleNotes =
    showFilter && trimmedQuery
      ? notes
          .map((note) => ({
            note,
            // Titles first, but a note's body is where the entity is
            // actually discussed, so it counts too.
            score: Math.max(
              scoreMatch(trimmedQuery, note.title),
              scoreMatch(trimmedQuery, note.content),
            ),
          }))
          .filter((row) => row.score >= 0)
          .sort((a, b) => b.score - a.score)
          .map((row) => row.note)
      : notes;

  return (
    <div className={styles.notesTab}>
      <StaleNotice error={error} noun="notes" onRetry={refetch} />
      {showFilter ? (
        <SearchInput
          size="sm"
          className={styles.listFilter}
          placeholder="Filter notes…"
          aria-label="Filter notes"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
        />
      ) : null}
      {notes.length === 0 ? (
        <EmptyState>
          No notes mention {entity.name} yet. Link one with [[{entity.name}]].
        </EmptyState>
      ) : visibleNotes.length === 0 ? (
        <EmptyState>No note matches that filter.</EmptyState>
      ) : (
        <ul className={styles.noteList}>
          {visibleNotes.map((note) => (
            <li key={note.id} className={styles.noteRow}>
              <RowButton
                data-stacked="true"
                className={styles.noteButton}
                onClick={() => openNoteWindow(note.id, note.title)}
              >
                <span className={styles.noteTitle}>{note.title}</span>
                <span className={styles.notePreview}>
                  {notePreview(note.content)}
                </span>
                {/* Both were already being fetched and thrown away: which
                    notes a Storyteller shared, and how stale each one is. */}
                <span className={styles.noteMeta}>
                  <span className={styles.noteVisibility}>
                    {note.visibility}
                  </span>
                  <span>{formatRelativeTimestamp(note.updatedAt)}</span>
                </span>
              </RowButton>
            </li>
          ))}
        </ul>
      )}

      {canCreateNote ? (
        <Button type="button" variant="secondary" onClick={openCreateWindow}>
          <Icon icon={Plus} size={15} aria-hidden="true" />
          New note
        </Button>
      ) : null}
    </div>
  );
}
