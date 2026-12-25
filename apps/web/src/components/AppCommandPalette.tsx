import { useEffect, useMemo, useState } from "react";
import { useQuery } from "urql";
import {
  CalendarDays,
  FilePlus,
  History,
  Keyboard,
  Plus,
  Search,
  Shapes,
  StickyNote,
} from "lucide-react";
import { CommandPalette, Icon } from "@campaignos/ui";
import type { CommandPaletteSection } from "@campaignos/ui";

import { SearchCampaignDocument, SessionsDocument } from "../gql/graphql";
import { useAllEntities } from "../hooks/useAllEntities";
import { useAllNotes } from "../hooks/useAllNotes";
import type { CampaignRole } from "../gql/graphql";
import { canAuthorNotes, isWritingRole } from "../hooks/useCampaignRole";
import { useDebouncedValue } from "../hooks/useDebouncedValue";
import { formatGraphQLError } from "../lib/graphqlError";
import { useDesktopWindows } from "../lib/DesktopWindowsContext";
import { useOpenEntityWindow } from "../hooks/useOpenEntityWindow";
import { useOpenNoteWindow } from "../hooks/useOpenNoteWindow";
import { useOpenSearchHit } from "../hooks/useOpenSearchHit";
import { useQuickCreateWindows } from "../hooks/useQuickCreateWindows";
import { penalizeSecondary, scoreMatch } from "../lib/commandScore";
import { useSearchQuery } from "../lib/SearchQueryContext";
import {
  isSearchableTerm,
  nonEmptyGroups,
  searchDataForTerm,
  searchHitHeading,
  searchHitKey,
  searchSnippetText,
  searchTypeMeta,
} from "../lib/searchResults";
import type { SearchGroupResult, SearchHitResult } from "../lib/searchResults";
import { formatShortcut, SHORTCUTS } from "../lib/shortcuts";
import { formatDate } from "../lib/timestamps";
import { runShortcut } from "../hooks/useWindowShortcuts";
import { useShortcutsWindow } from "../hooks/useShortcutsWindow";
import type { EntitySummary } from "./EntityWindow";

export interface AppCommandPaletteProps {
  campaignId: string;
  role?: CampaignRole;
  // Lets the start-menu shortcut run from a palette row. Optional because
  // MobileDesktop mounts the palette without a start menu behind it.
  onStartToggle?: () => void;
  // The campaign's switched-off features (Campaign.disabledWindows). Rows
  // that would open one of their windows are left out: the desktop never
  // draws a disabled window, so picking one marked it open, invisibly, and
  // the taskbar then treated that invisible window as the one in front.
  disabledWindows?: readonly string[];
  // Whether the shell can draw a window id — the same filter the keyboard
  // shortcuts get (see useWindowShortcuts' canShow). Forwarded to the shortcut
  // rows so running one from here acts on the same window the keys would.
  canShow?: (id: string) => boolean;
}

const MAX_RESULTS_PER_SECTION = 8;

const NO_DISABLED_WINDOWS: readonly string[] = [];

/**
 * Hits per content type asked of the server.
 *
 * Small on purpose. The palette is the fast case — "what was that innkeeper
 * called" — and five types at five rows each is already more list than
 * anybody scans in a hurry. Explorer is where twenty-five hits across five
 * types belongs, and the last row of these sections is how you get there.
 */
const SEARCH_RESULTS_PER_TYPE = 5;

// Matches Explorer's. Long enough to skip the prefixes of a word being
// typed, short enough that a pause between words still feels immediate.
const SEARCH_DEBOUNCE_MS = 250;

interface ScoredItem<T> {
  score: number;
  value: T;
  id: string;
  label: string;
  sublabel?: string;
}

function rank<T>(
  query: string,
  values: T[],
  toSearchable: (value: T) => {
    id: string;
    label: string;
    sublabel?: string;
    // What to match the query against when that isn't the same text as the
    // sublabel — a note matches on its whole body, but shows only a snippet.
    searchText?: string;
  },
): ScoredItem<T>[] {
  return values
    .map((value) => {
      const { id, label, sublabel, searchText } = toSearchable(value);
      const haystack = searchText ?? sublabel;
      const score = Math.max(
        scoreMatch(query, label),
        // Penalised so a title hit always outranks a body hit.
        haystack ? penalizeSecondary(scoreMatch(query, haystack)) : -1,
      );
      return { score, value, id, label, sublabel };
    })
    .filter((item) => item.score >= 0)
    .sort((a, b) => b.score - a.score)
    .slice(0, MAX_RESULTS_PER_SECTION);
}

const ENTER_FALLBACK_SKIP_IDS = ["search:all"] as const;

/**
 * How strongly a row's label answers what was typed: 3 exactly, 2 when the
 * label starts with it, 1 when a word inside the label does, 0 otherwise
 * (a fuzzy or mid-word match).
 */
function prefixStrength(label: string, typed: string): number {
  const text = label.toLowerCase();
  if (!typed) return 0;
  if (text === typed) return 3;
  if (text.startsWith(typed)) return 2;
  for (let at = text.indexOf(typed); at > 0; at = text.indexOf(typed, at + 1)) {
    if (!/[\p{L}\p{N}]/u.test(text[at - 1])) return 1;
  }
  return 0;
}

/**
 * What Enter with nothing highlighted may not pick while content matched.
 *
 * Commands sit above the results (see the sections below), so the palette's
 * "first row" fallback committed a command whenever the query happened to be
 * a substring of one: typing "close" to find the location Close Ward closed
 * the front window. Skipping every command that wasn't typed out in full
 * over-corrected — "new ent" or "minim" then opened whatever content matched
 * instead of the command plainly being typed.
 *
 * So a command keeps the fallback when what was typed is a prefix of its
 * label or of a word in it, and no content row is matched at least as
 * strongly — a tie goes to the content, which is the Close Ward case.
 * Anything weaker (a fuzzy or mid-word match) leaves Enter to the content.
 */
function enterFallbackSkipIds(
  query: string,
  sections: CommandPaletteSection[],
): readonly string[] {
  const isCommand = (id: string) =>
    id.startsWith("action:") ||
    id.startsWith("shortcut:") ||
    id === "shortcut-help";
  const items = sections.flatMap((section) => section.items);
  const content = items.filter(
    (item) => !isCommand(item.id) && item.id !== "search:all",
  );
  if (content.length === 0) {
    return ENTER_FALLBACK_SKIP_IDS;
  }
  const typed = query.trim().toLowerCase();
  const contentBest = Math.max(
    ...content.map((item) => prefixStrength(item.label, typed)),
  );
  return [
    ...ENTER_FALLBACK_SKIP_IDS,
    ...items
      .filter(
        (item) =>
          isCommand(item.id) &&
          prefixStrength(item.label, typed) <= contentBest,
      )
      .map((item) => item.id),
  ];
}

// A hit's subtitle as the palette shows it. A session's is its calendar date,
// which the server sends as a bare yyyy-mm-dd precisely so it can be rendered
// in the viewer's locale here; every other type's subtitle (an entity's type,
// an event's in-fiction date label) is free text shown as-is.
function searchHitSubtitle(hit: SearchHitResult): string | undefined {
  if (!hit.subtitle) {
    return undefined;
  }
  return hit.type === "SESSION"
    ? formatDate(hit.subtitle.slice(0, 10))
    : hit.subtitle;
}

function previewOf(content: string): string {
  const flat = content.replace(/\s+/g, " ").trim();
  return flat.length > 80 ? `${flat.slice(0, 80)}…` : flat;
}

// Global ⌘K/Ctrl+K palette. Mounted once per campaign (inside
// DesktopWindowsContext.Provider, which CampaignDesktopPage owns) — works
// the same on mobile and desktop since it's a full-screen overlay, not part
// of the sidebar+board layout.
//
// Two modes, and the split is the point (KAN-281). With the box empty it is a
// *browser*: Recent, the create actions, and the campaign's entities, notes
// and sessions listed from the queries below. Type into it and it becomes a
// *search*: the same three client-side lists are replaced by `searchCampaign`,
// which reaches note bodies, timeline events and chat that no client-side
// filter over a fetched list ever could — and reaches them under the server's
// visibility rules rather than over whatever the client happened to fetch.
export function AppCommandPalette({
  campaignId,
  role,
  onStartToggle,
  disabledWindows = NO_DISABLED_WINDOWS,
  canShow,
}: AppCommandPaletteProps) {
  const notesEnabled = !disabledWindows.includes("notes");
  const sessionsEnabled = !disabledWindows.includes("sessions");
  const explorerEnabled = !disabledWindows.includes("explorer");
  const chatEnabled = !disabledWindows.includes("chat");
  const desktop = useDesktopWindows();
  const { recentIds, restoreWindow } = desktop;
  const { toggleShortcutsWindow } = useShortcutsWindow(desktop);
  const openEntityWindow = useOpenEntityWindow(campaignId);
  const openNoteWindow = useOpenNoteWindow(campaignId);
  const openSearchHit = useOpenSearchHit(campaignId);
  const { setQuery: setSharedSearchQuery } = useSearchQuery();

  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [activeId, setActiveId] = useState<string | null>(null);

  const [{ data: entitiesData }, reexecuteEntities] = useAllEntities({
    campaignId,
    pause: !open,
  });
  const [{ data: notesData }] = useAllNotes({
    campaignId,
    pause: !open || !notesEnabled,
  });
  const [{ data: sessionsData }] = useQuery({
    query: SessionsDocument,
    variables: { campaignId },
    pause: !open || !sessionsEnabled,
  });

  const debouncedQuery = useDebouncedValue(query, SEARCH_DEBOUNCE_MS);
  const searchTerm = debouncedQuery.trim();
  const searching = isSearchableTerm(searchTerm);

  const [
    { data: searchResponse, fetching: searchFetching, error: searchError },
  ] = useQuery({
    query: SearchCampaignDocument,
    variables: {
      campaignId,
      query: searchTerm,
      types: null,
      limit: SEARCH_RESULTS_PER_TYPE,
    },
    pause: !open || !searching,
  });
  const searchData = searchDataForTerm(searchResponse, searchTerm);
  // Whether the server's answer for *this* term is on screen. The browse
  // lists give way to it only once it has arrived: gating them on `searching`
  // alone emptied the palette for the whole round trip after the debounce.
  const showingSearchResults = searching && searchData !== undefined;
  // A failed search leaves only the client-side title matches, which read as
  // "nothing else mentions this" unless the failure is said. Not while the box
  // has moved past the term that failed, or while that term is being retried.
  const searchFailed =
    searching &&
    !searchData &&
    !searchFetching &&
    Boolean(searchError) &&
    query.trim() === searchTerm;

  // No "keep the previous results while the next query is in flight" here, on
  // purpose — urql does keep them, which is what searchDataForTerm above
  // discards. They would only show during the round trip after a 250ms pause in
  // typing, and what it would show is the answer to a *different* question —
  // the hits for "quicksilve" sitting under a box reading "quicksilver". The
  // command sections stay put through the gap, so the palette never blanks.
  const searchGroups = useMemo(
    () =>
      searching
        ? nonEmptyGroups(
            searchData?.searchCampaign.groups ?? [],
            disabledWindows,
          )
        : [],
    [searching, searchData, disabledWindows],
  );

  // Every hit on screen, by the id its row carries, so committing a row does
  // not have to re-find it across five groups.
  const hitsByKey = useMemo(() => {
    const map = new Map<string, SearchHitResult>();
    for (const group of searchGroups) {
      for (const hit of group.hits) {
        map.set(searchHitKey(hit), hit);
      }
    }
    return map;
  }, [searchGroups]);

  const entities: EntitySummary[] = useMemo(
    () => entitiesData?.entities ?? [],
    [entitiesData],
  );
  // A paused query keeps whatever it last returned, so the switch is read
  // here too: a feature turned off mid-session must not leave its rows up.
  const notes = useMemo(
    () => (notesEnabled ? (notesData?.notes ?? []) : []),
    [notesEnabled, notesData],
  );
  const sessions = useMemo(
    () => (sessionsEnabled ? (sessionsData?.sessions ?? []) : []),
    [sessionsEnabled, sessionsData],
  );

  const isWriter = isWritingRole(role);
  // Same window ids and the same post-create behavior as the start menu and
  // the desktop's context menu — see useQuickCreateWindows.
  const { openCreateEntityWindow, openCreateNoteWindow } =
    useQuickCreateWindows(campaignId, {
      onEntityCreated: () =>
        reexecuteEntities({ requestPolicy: "network-only" }),
    });

  useEffect(() => {
    function handleKeyDown(event: KeyboardEvent) {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "k") {
        // A held key auto-repeats, which toggled the palette open and shut
        // as fast as the repeat rate. And a native <dialog> (a confirm, the
        // image cropper) owns the keyboard while it is open: opening the
        // palette over it stacked a second modal on the first — the same
        // guard useWindowShortcuts' modalOverlayOpen() applies. The palette's
        // own panel is role="dialog", not a <dialog>, so ⌘K still closes it.
        if (event.repeat || document.querySelector("dialog[open]")) {
          return;
        }
        event.preventDefault();
        // Closing by shortcut clears the box the same way closePalette does,
        // so reopening starts from the browser rather than the last search.
        setOpen((current) => !current);
        setQuery("");
        setActiveId(null);
      }
    }
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, []);

  function closePalette() {
    setOpen(false);
    setQuery("");
    setActiveId(null);
  }

  // Cross-referenced against `entities` rather than fetched separately —
  // recentIds only stores ids (KAN-100), the name/type still comes from the
  // same entities query every other section already uses.
  const recentEntities = useMemo(
    () =>
      recentIds
        .map((id) => entities.find((entity) => entity.id === id))
        .filter((entity): entity is EntitySummary => Boolean(entity)),
    [recentIds, entities],
  );
  // Prefixed "recent:" rather than reusing "entity:" — the same entity can
  // legitimately appear in both the Recent and Entities sections at once,
  // and CommandPalette's flattened keyboard nav needs every item id unique.
  const recentMatches = useMemo(
    () =>
      rank(query, recentEntities, (entity) => ({
        id: `recent:${entity.id}`,
        label: entity.name,
        sublabel: entity.type,
      })),
    [query, recentEntities],
  );
  // The three browse lists below only render while the box is empty; once a
  // query is typed the server's groups replace them, so ranking them too
  // would be work whose output is discarded.
  const entityMatches = useMemo(
    () =>
      showingSearchResults
        ? []
        : rank(query, entities, (entity) => ({
            id: `entity:${entity.id}`,
            label: entity.name,
            sublabel: entity.type,
          })),
    [showingSearchResults, query, entities],
  );
  const noteMatches = useMemo(
    () =>
      showingSearchResults
        ? []
        : rank(query, notes, (note) => ({
            id: `note:${note.id}`,
            // Title only: the browse list is the light Notes document, which
            // carries no bodies (see notes.graphql). Anything typed goes to
            // the server's search, which does reach note bodies.
            label: note.title,
          })),
    [showingSearchResults, query, notes],
  );
  const sessionMatches = useMemo(
    () =>
      showingSearchResults
        ? []
        : rank(query, sessions, (session) => ({
            id: `session:${session.id}`,
            label: `Session ${session.sessionNumber}`,
            sublabel: session.summary
              ? previewOf(session.summary)
              : formatDate(session.date.slice(0, 10)),
          })),
    [showingSearchResults, query, sessions],
  );
  const actionItems = useMemo(() => {
    const actions = [
      {
        id: "action:new-entity",
        label: "New Entity",
        sublabel: "Create a new entity",
      },
      {
        id: "action:new-note",
        label: "New Note",
        sublabel: "Create a new note",
      },
    ];
    // New Entity is a writer action; New Note is CREATE_NOTE (Players hold
    // it too) and goes with the notes feature.
    const canCreateNote = canAuthorNotes(role) && notesEnabled;
    return actions
      .filter((action) =>
        action.id === "action:new-note" ? canCreateNote : isWriter,
      )
      .map((action) => ({
        ...action,
        // scoreMatch already returns 0 for an empty query, so the actions
        // list in full until something is typed — and then only when they
        // match. Clamping a miss up to 0 here kept them listed at the top
        // for every query, and Enter's best-match fallback committed "New
        // Entity" when someone typed an NPC's name.
        score: scoreMatch(query, action.label),
      }))
      .filter((action) => action.score >= 0);
  }, [query, isWriter, notesEnabled, role]);

  // The shortcuts themselves, so someone hunting "how do I minimize" finds
  // the answer where they're already searching. Rendered from the same table
  // the key handler matches against, and each row runs the same action rather
  // than only telling you which keys to press. The palette's own ⌘K is left
  // out — it's already open — but it is listed in the Shortcuts window, which
  // this section's last row opens.
  const shortcutItems = useMemo(() => {
    const rows = [
      ...SHORTCUTS.filter(
        (shortcut) =>
          shortcut.id !== "palette" && (chatEnabled || shortcut.id !== "chat"),
      ).map((shortcut) => ({
        id: `shortcut:${shortcut.id}`,
        label: shortcut.label,
        sublabel: formatShortcut(shortcut),
      })),
      {
        id: "shortcut-help",
        label: "Keyboard shortcuts",
        sublabel: "Show every shortcut",
      },
    ];

    return rows
      .map((row) => ({
        ...row,
        score: Math.max(
          scoreMatch(query, row.label),
          penalizeSecondary(scoreMatch(query, row.sublabel)),
        ),
      }))
      .filter((row) => row.score >= 0)
      .sort((a, b) => b.score - a.score)
      .slice(0, MAX_RESULTS_PER_SECTION);
  }, [query, chatEnabled]);

  function searchSection(group: SearchGroupResult): CommandPaletteSection {
    const meta = searchTypeMeta(group.type);
    return {
      label: meta.plural,
      items: group.hits.map((hit) => ({
        id: `hit:${searchHitKey(hit)}`,
        label: searchHitHeading(hit),
        // The excerpt the server centred on the match, not the head of the
        // text — a phrase 400 characters into a note would otherwise be
        // reported with a preview that shows nothing of why it matched.
        sublabel: searchSnippetText(hit) || searchHitSubtitle(hit),
        icon: <Icon icon={meta.icon} size={16} aria-hidden="true" />,
      })),
    };
  }

  const sections: CommandPaletteSection[] = [
    {
      label: "Recent",
      items: recentMatches.map(({ id, label, sublabel }) => ({
        id,
        label,
        sublabel,
        icon: <Icon icon={History} size={16} aria-hidden="true" />,
      })),
    },
    {
      label: "Actions",
      items: actionItems.map(({ id, label, sublabel }) => ({
        id,
        label,
        sublabel,
        icon: (
          <Icon
            icon={id === "action:new-note" ? FilePlus : Plus}
            size={16}
            aria-hidden="true"
          />
        ),
      })),
    },
    // Commands stay above the search results, always. A query that happens to
    // match thirty notes must not push "New Note" off the bottom of the list.
    {
      label: "Shortcuts",
      items: shortcutItems.map(({ id, label, sublabel }) => ({
        id,
        label,
        sublabel,
        icon: <Icon icon={Keyboard} size={16} aria-hidden="true" />,
      })),
    },
    {
      label: "Search",
      // Only while Explorer is on: it is the window this row opens.
      items:
        searching && explorerEnabled
          ? [
              {
                id: "search:all",
                label: `See all results for “${searchTerm}”`,
                sublabel: "Open in Explorer",
                icon: <Icon icon={Search} size={16} aria-hidden="true" />,
              },
            ]
          : [],
    },
    // Below the escape hatch, deliberately. Five types at five rows each
    // overflows the palette, so a "see all" row underneath them would sit
    // twenty rows down a scroll nobody makes — the affordance for "this is
    // too much for a palette" has to be visible before the too-much part.
    ...searchGroups.map(searchSection),
    // The browse lists. Empty whenever a query is typed, so they collapse out
    // of the palette entirely the moment the server's groups take over.
    {
      label: "Entities",
      items: entityMatches.map(({ id, label, sublabel }) => ({
        id,
        label,
        sublabel,
        icon: <Icon icon={Shapes} size={16} aria-hidden="true" />,
      })),
    },
    {
      label: "Notes",
      items: noteMatches.map(({ id, label, sublabel }) => ({
        id,
        label,
        sublabel,
        icon: <Icon icon={StickyNote} size={16} aria-hidden="true" />,
      })),
    },
    {
      label: "Sessions",
      items: sessionMatches.map(({ id, label, sublabel }) => ({
        id,
        label,
        sublabel,
        icon: <Icon icon={CalendarDays} size={16} aria-hidden="true" />,
      })),
    },
  ].filter((section) => section.items.length > 0);

  function handleCommit(id: string) {
    if (id === "shortcut-help") {
      toggleShortcutsWindow();
      closePalette();
      return;
    }

    if (id === "search:all") {
      // Explorer's toolbar search *is* the full search surface — it shares
      // this query through SearchQueryContext, so it comes up already showing
      // these results rather than an empty box asking for them again.
      setSharedSearchQuery(query);
      restoreWindow("explorer");
      closePalette();
      return;
    }

    const separatorIndex = id.indexOf(":");
    const kind = id.slice(0, separatorIndex);
    const value = id.slice(separatorIndex + 1);

    if (kind === "hit") {
      const hit = hitsByKey.get(value);
      if (hit) {
        // The same opener Explorer uses, so a result leads to the same
        // place from either surface.
        openSearchHit(hit);
      }
    } else if (kind === "entity" || kind === "recent") {
      const entity = entities.find((candidate) => candidate.id === value);
      if (entity) {
        openEntityWindow(entity);
      }
    } else if (kind === "note") {
      // Opens the note itself — the point of finding a specific note in the
      // palette is to land on it. The lookup is only for the window's title:
      // NoteViewWindow fetches the note by id on its own, so a row that has
      // outlived the list it came from still opens rather than falling back
      // to a Notes app that no longer exists. Same `?? "Note"` the wiki-link
      // and backlink openers use.
      const note = notes.find((candidate) => candidate.id === value);
      openNoteWindow(value, note?.title ?? "Note");
    } else if (kind === "session") {
      // Shown and raised, never toggled: toggle hid an already-open Sessions
      // window, which is the opposite of picking a session to look at.
      restoreWindow("sessions");
    } else if (kind === "action" && value === "new-entity") {
      openCreateEntityWindow();
    } else if (kind === "action" && value === "new-note") {
      openCreateNoteWindow(isWriter ? {} : { visibility: "PRIVATE" });
    } else if (kind === "shortcut") {
      // Closing first: the palette's own overlay is what modalOverlayOpen()
      // in useWindowShortcuts guards against, and several of these act on
      // "the window in front", which is nothing while the palette is up.
      closePalette();
      runShortcut(
        value as (typeof SHORTCUTS)[number]["id"],
        desktop,
        onStartToggle ?? (() => {}),
        canShow,
      );
      return;
    }

    closePalette();
  }

  return (
    <CommandPalette
      open={open}
      query={query}
      onQueryChange={setQuery}
      sections={sections}
      activeId={activeId}
      onActiveChange={setActiveId}
      onCommit={handleCommit}
      onClose={closePalette}
      // "See all results" sits above the hits on purpose (see the sections
      // above), but it is a way out of the palette rather than a match, so
      // Enter with nothing highlighted goes to the best hit instead.
      enterFallbackSkipIds={enterFallbackSkipIds(query, sections)}
      notice={
        searchFailed
          ? `Couldn't search the campaign. ${formatGraphQLError(searchError) ?? "Try again in a moment."}`
          : undefined
      }
    />
  );
}
