import { createElement, lazy, Suspense } from "react";
import type { ComponentType, ReactNode } from "react";
import type { LucideIcon } from "lucide-react";
import {
  findCombatPlugin,
  hasAnyCombatPlugin,
  KNOWN_PLUGINS,
} from "@campaignos/plugin-runtime";
import type { ToggleableWindowId } from "@campaignos/domain";
import { EmptyState } from "@campaignos/ui";
import {
  CalendarDays,
  ClipboardCheck,
  Clock,
  Dices,
  MessageSquare,
  FolderTree,
  Gauge,
  Map as MapIcon,
  Network,
  Palette,
  StickyNote,
  Swords,
  Timer,
  Users,
  AudioLines,
} from "lucide-react";

import { ChatWindow } from "../components/ChatWindow";
import { CountersWindow } from "../components/CountersWindow";
import { SheetApprovalsWindow } from "../components/SheetApprovalsWindow";
import { DiceRollsWindow } from "../components/DiceRollsWindow";
import { ExplorerWindow } from "../components/ExplorerWindow";
import { MembersWindow } from "../components/MembersWindow";
import { SessionsWindow } from "../components/SessionsWindow";
import { ThemeSettingsWindow } from "../components/ThemeSettingsWindow";
import { TimelineWindow } from "../components/TimelineWindow";
import { TimersWindow } from "../components/TimersWindow";
import { SoundboardWindow } from "../components/SoundboardWindow";
import type { LayoutMap } from "../hooks/useDesktopLayout";
import type { CampaignRole } from "../gql/graphql";
import { systemName } from "./knownSystems";

// Lazy-loaded (KAN-181): each pulls in a heavy dependency
// (@xyflow/react + custom layout engine, Leaflet, @uiw/react-md-editor)
// that would otherwise ship in the main bundle every client downloads and
// parses on login, regardless of whether it ever opens the window.
const RelationshipGraphWindow = lazy(() =>
  import("../components/RelationshipGraphWindow").then((m) => ({
    default: m.RelationshipGraphWindow,
  })),
);
const MapsWindow = lazy(() =>
  import("../components/MapsWindow").then((m) => ({
    default: m.MapsWindow,
  })),
);
// Lazy for the same reason as the three above, though without a single named
// heavy dependency: the roster, the turn tracker, and whatever combatant card
// the active game system registers all land in this chunk.
const CombatWindow = lazy(() =>
  import("../components/CombatWindow").then((m) => ({
    default: m.CombatWindow,
  })),
);

function renderLazy(Component: ComponentType) {
  return createElement(
    Suspense,
    { fallback: createElement(EmptyState, null, "Loading…") },
    createElement(Component),
  );
}

export interface WindowCatalogEntry {
  id: string;
  title: string;
  // Drawn wherever this window is offered: desktop icon, taskbar button,
  // start-menu tile. Lives on the catalog entry so those three surfaces
  // can't drift apart the way the old sidebar's own WORLD_NAV list did.
  icon: LucideIcon;
  render: () => ReactNode;
  // When set, the window is hidden from the dock/board for any viewer whose
  // role isn't in this list. Undefined means visible to every campaign member.
  visibleToRoles?: CampaignRole[];
  // Whether the OWNER can turn this window off campaign-wide from Manage
  // Campaign (e.g. a one-shot with no relationship graph). Members and Theme
  // aren't toggleable — Members is the roster/identity window, Theme is
  // already owner-only settings, neither is a "feature a campaign might not
  // need". Must match TOGGLEABLE_WINDOW_IDS in @campaignos/domain's Campaign.
  toggleable?: boolean;
  // Hidden from mobile surfaces (Start Menu, taskbar, mobile panel)
  // regardless of role/toggle state — for windows too heavy or
  // analysis-oriented to be a reasonable phone experience (KAN-180).
  mobileHidden?: boolean;
}

// Data-driven so future windows can plug in by adding a catalog entry,
// without touching the desktop shell.
// Whether any installed game system provides combat. The Combat window is
// core furniture — its id, title, icon, position, role gating and default
// geometry are all defined right here and a plugin cannot touch any of them.
// What a plugin decides is only whether there is anything to drive it: with
// no combat-capable system installed, the window could never do anything, so
// it isn't offered. Same category of call as Campaign.disabledWindows.
// Build-wide only: whether a particular campaign's system has combat is
// answered per campaign by systemUnavailableWindowIds below.
const HAS_COMBAT_SYSTEM = hasAnyCombatPlugin(KNOWN_PLUGINS);

export const WINDOW_CATALOG: WindowCatalogEntry[] = (
  [
    {
      id: "members",
      icon: Users,
      title: "Members",
      render: () => createElement(MembersWindow),
      // Owner: full CRUD. Storyteller/Co-Storyteller: read-only. Player
      // visibility is an open question per KAN-81/KAN-62, so Players (and
      // Observers) don't see this window at all.
      visibleToRoles: ["OWNER", "STORYTELLER", "CO_STORYTELLER"],
    },
    {
      id: "sessions",
      icon: CalendarDays,
      title: "Sessions",
      render: () => createElement(SessionsWindow),
      toggleable: true,
    },
    {
      id: "timeline",
      icon: Clock,
      title: "Timeline",
      render: () => createElement(TimelineWindow),
      toggleable: true,
    },
    {
      id: "diceRolls",
      icon: Dices,
      title: "Dice Rolls",
      render: () => createElement(DiceRollsWindow),
      // Every role can see the log; the server-side CREATE_DICE_ROLL
      // permission (OBSERVER excluded) is what actually gates who can roll,
      // enforced per-mutation, not by hiding the window (same split as Maps).
      toggleable: true,
    },
    {
      id: "chat",
      icon: MessageSquare,
      title: "Chat",
      render: () => createElement(ChatWindow),
      // Every role sees the window: an OBSERVER reading the table's chat
      // without being able to post is the point of that role, and the server
      // gates posting on SEND_CHAT_MESSAGE per-mutation rather than by
      // hiding anything — the same split Dice Rolls and Maps use.
      toggleable: true,
    },
    {
      id: "explorer",
      icon: FolderTree,
      title: "Explorer",
      render: () => createElement(ExplorerWindow),
      // Browse the campaign's folders, and search it: the toolbar's search
      // box runs `searchCampaign` across all five content types, not the
      // two the tree holds (KAN-281). Entity and note reads are filtered
      // server-side same as everywhere else that lists them (Start Menu,
      // Relationship Graph), and so is every search hit — every role can see
      // the window itself. The notes branch additionally disappears when the
      // Owner has disabled the Notes feature, which ExplorerWindow reads off
      // Campaign.disabledWindows.
      //
      // That branch is now the ONLY notes surface: the Notes app it grew out
      // of has been retired, since this window already rendered the full
      // parentNoteId hierarchy it never could. Deleting a note moved to
      // NoteViewWindow's titlebar, where entities and events already keep
      // theirs.
      //
      // Still toggleable, and search does not change that: an Owner turning
      // Explorer off is turning off a window, not the ability to search —
      // the ⌘K palette is mounted unconditionally and searches the same way.
      toggleable: true,
    },
    {
      id: "counters",
      icon: Gauge,
      title: "Counters",
      render: () => createElement(CountersWindow),
      // Every role sees the window now (KAN-278); the API returns a writer
      // every counter and everyone else only the ones deliberately revealed,
      // with each counter's per-step consequences redacted below the writer
      // tier. That is the Timers split below, not the "hide it entirely" this
      // window used to need back when a counter had no player-facing form at
      // all. A player with no revealed clocks opens an empty window, which is
      // the correct answer to "is the Storyteller running a doom clock" — the same
      // answer they get for a campaign that has none.
      toggleable: true,
    },
    {
      id: "timers",
      icon: Timer,
      title: "Timers",
      render: () => createElement(TimersWindow),
      // Every role sees the window: a clock the table can't read isn't doing
      // its job, and the API already filters the list per role
      // (visibleToPlayers). The start/pause/edit controls inside are gated on
      // isWriter — the Maps/Dice Rolls split, not Counters' "hide it entirely".
      toggleable: true,
    },
    {
      id: "soundboard",
      icon: AudioLines,
      title: "Soundboard",
      render: () => createElement(SoundboardWindow),
      // Storyteller tier: this is the library and the faders, i.e. the
      // controls. Every role still hears the mix and gets their own local
      // levels through SoundboardWidget, which is mounted outside the window
      // manager entirely — so hiding this window from players hides the
      // controls, not the sound.
      visibleToRoles: ["OWNER", "STORYTELLER", "CO_STORYTELLER"],
      toggleable: true,
    },
    {
      id: "relationships",
      icon: Network,
      title: "Relationships",
      render: () => renderLazy(RelationshipGraphWindow),
      // Every role can see it: the create/edit affordances inside (the
      // toolbar's Connect and Add buttons, and clicking an edge) are
      // writer-gated on their own, so a player still gets the read-only
      // graph they came for.
      toggleable: true,
      // Dense analysis tooling (custom force/circle/grid layout engine),
      // not a mobile-appropriate view — excluded on phones (KAN-180).
      mobileHidden: true,
    },
    {
      id: "maps",
      icon: MapIcon,
      title: "Maps",
      render: () => renderLazy(MapsWindow),
      // Markers/territories/the custom map image (KAN-51/52) have no
      // visibility rules of their own yet, so every role can see the window,
      // same as Relationships — write access is still gated per-action inside
      // MapsWindow (isWriter).
      toggleable: true,
    },
    {
      id: "combat",
      icon: Swords,
      title: "Combat",
      render: () => renderLazy(CombatWindow),
      // Every role can see the fight in progress (same split as Dice Rolls) —
      // the server-side EDIT_ENTITY-tier gate on mutatePluginState is what
      // actually restricts who can control it.
      toggleable: true,
    },
    {
      id: "sheetApprovals",
      icon: ClipboardCheck,
      title: "Sheet Approvals",
      render: () => createElement(SheetApprovalsWindow),
      // The review queue for player-proposed sheet changes — the same
      // writer tier the API's sheetChangeRequests query enforces. Not
      // toggleable: with approval off the queue is simply empty, and hiding
      // it while requests are pending would strand them.
      visibleToRoles: ["OWNER", "STORYTELLER", "CO_STORYTELLER"],
    },
    {
      id: "theme",
      icon: Palette,
      title: "Theme",
      render: () => createElement(ThemeSettingsWindow),
      // Campaign-wide preset/background is guarded server-side by
      // MANAGE_CAMPAIGN_SETTINGS, which only the single OWNER per campaign
      // holds — so the window itself is owner-only, unlike Maps/Members
      // above which are readable by more roles and gate per-action instead.
      visibleToRoles: ["OWNER"],
    },
  ] satisfies WindowCatalogEntry[]
).filter((entry) => entry.id !== "combat" || HAS_COMBAT_SYSTEM);

// Windows that presume players at the table, force-hidden in a scenario
// workspace (Campaign.kind === "SCENARIO") on top of whatever the owner
// disabled. Client-side polish only — the API rejects the underlying
// mutations regardless (see apps/api's requirePlayableCampaign). Members is
// in here despite not being toggleable: a scenario's roster is by
// definition just its owner. Chat too: the API refuses every message in a
// scenario, so its composer could only ever fail.
export const SCENARIO_HIDDEN_WINDOW_IDS = [
  "members",
  "sessions",
  "diceRolls",
  "chat",
] as const;

// Windows this campaign's declared system cannot drive, folded into the
// shell's disabledWindows alongside SCENARIO_HIDDEN_WINDOW_IDS. Combat exists
// in the build if any plugin provides it, but a campaign only gets its own
// system's combat (none at all for a core-only campaign) — without this the
// window was offered to a core-only table and every action in it
// was refused by the server.
export function systemUnavailableWindowIds(
  systemId: string | null | undefined,
): string[] {
  return findCombatPlugin(KNOWN_PLUGINS, systemId) === null ? ["combat"] : [];
}

// Why a feature toggle is greyed out in the campaign/scenario settings forms
// for this system, or null when every toggle applies. Offering Combat to a
// system with no combat rules let an owner "enable" a window the desktop
// would never draw.
export function systemUnavailableFeatureHint(
  systemId: string | null | undefined,
): string | null {
  if (!systemUnavailableWindowIds(systemId).includes("combat")) {
    return null;
  }
  const name = systemName(systemId);
  return name
    ? `Combat isn't available: ${name} has no combat rules in this build.`
    : "Combat needs a game system with combat rules — pick one below.";
}

export function visibleWindowCatalog(
  role: CampaignRole | undefined,
  disabledWindows: string[] = [],
  isMobile = false,
): WindowCatalogEntry[] {
  return WINDOW_CATALOG.filter(
    (entry) =>
      (!entry.visibleToRoles ||
        (role && entry.visibleToRoles.includes(role))) &&
      !disabledWindows.includes(entry.id) &&
      !(isMobile && entry.mobileHidden),
  );
}

// One row in the on/off list Manage Campaign and the two create dialogs show.
export interface CampaignFeatureToggle {
  id: ToggleableWindowId;
  icon: LucideIcon;
  title: string;
}

// Toggles whose feature outlived the window that used to carry it, so there
// is no catalog entry to take an icon and a label from.
//
// `notes` is here because the Notes app was retired into Explorer's notes
// branch: the feature it gated is still real — ExplorerWindow reads it off
// Campaign.disabledWindows to decide whether to offer that branch at all —
// but it no longer names a window. Deriving this list from the catalog alone
// would drop the id, and since all three dialogs REBUILD disabledWindows by
// filtering this list, dropping it would quietly re-enable notes for every
// campaign that had them off the next time an owner saved settings.
const WINDOWLESS_FEATURE_TOGGLES: CampaignFeatureToggle[] = [
  { id: "notes", icon: StickyNote, title: "Notes" },
];

// The features an owner may turn off campaign-wide: the toggleable windows,
// in catalog order, followed by the ones that no longer have a window.
// windowCatalog.test.ts pins this against TOGGLEABLE_WINDOW_IDS — a new
// toggle in the domain that reaches neither the catalog nor the list above
// fails there rather than silently going missing from the settings dialogs.
export const CAMPAIGN_FEATURE_TOGGLES: CampaignFeatureToggle[] = [
  ...WINDOW_CATALOG.filter((entry) => entry.toggleable).map((entry) => ({
    id: entry.id as ToggleableWindowId,
    icon: entry.icon,
    title: entry.title,
  })),
  ...WINDOWLESS_FEATURE_TOGGLES,
];

export interface Viewport {
  width: number;
  height: number;
}

// The size BASE_LAYOUT's pixel values below were hand-tuned against — a
// modest laptop screen. createDefaultLayout() scales every window
// proportionally to how the *actual* viewport compares to this, so a 4K
// monitor doesn't open windows sized for a 13" laptop and a small laptop
// doesn't get windows tuned for a 1440p desktop.
export const REFERENCE_VIEWPORT: Viewport = { width: 1280, height: 800 };

// Bounds how far a window's shipped size is allowed to scale in either
// direction. Floored above 1 so a narrower-than-reference (but still
// desktop-class — anything smaller renders MobileDesktop instead)
// viewport doesn't shrink windows past comfortable use, and capped so an
// ultrawide or 4K monitor gets meaningfully bigger windows without a
// two-line list control ballooning to fill half the screen.
const MIN_LAYOUT_SCALE = 0.85;
const MAX_LAYOUT_SCALE = 1.75;

function layoutScale(viewport: Viewport): { x: number; y: number } {
  const clamp = (value: number) =>
    Math.min(MAX_LAYOUT_SCALE, Math.max(MIN_LAYOUT_SCALE, value));
  return {
    x: clamp(viewport.width / REFERENCE_VIEWPORT.width),
    y: clamp(viewport.height / REFERENCE_VIEWPORT.height),
  };
}

interface BaseWindowGeometry {
  x: number;
  y: number;
  width: number;
  height: number;
  z: number;
}

// Geometry every catalog window ships with, at REFERENCE_VIEWPORT scale.
// Every window starts closed (KAN-269): earlier versions opened Members and
// Sessions by default, but a first-time visitor never asked for those two in
// particular — the desktop icons, taskbar and Start Menu are how any window
// gets opened, and localStorage/the synced workspace state/a named preset
// are what bring back whatever a returning visitor actually had open.
const BASE_LAYOUT: Record<string, BaseWindowGeometry> = {
  members: { x: 356, y: 24, width: 380, height: 320, z: 3 },
  sessions: { x: 754, y: 24, width: 398, height: 340, z: 2 },
  timeline: { x: 28, y: 322, width: 480, height: 260, z: 1 },
  diceRolls: { x: 60, y: 380, width: 420, height: 340, z: 1 },
  // Narrow and tall, unlike the list windows around it: chat is one column of
  // wrapped prose, and the height is what decides how much of the
  // conversation is on screen at once.
  chat: { x: 500, y: 120, width: 380, height: 480, z: 1 },
  counters: { x: 220, y: 120, width: 420, height: 400, z: 1 },
  // Taller than Counters despite a similar list, because a timer row carries a
  // 22px readout and a progress bar on top of its title — at 360 a table with
  // four clocks had the third one clipped mid-row and the fourth off-screen.
  timers: { x: 260, y: 150, width: 400, height: 520, z: 1 },
  soundboard: { x: 300, y: 170, width: 420, height: 560, z: 1 },
  // Wider and taller than the entity-only Explorer needed: the tree now
  // carries two roots, and a note branch nests deeper than category/type
  // ever did, so both panes want the extra room before anything is dragged.
  explorer: { x: 100, y: 60, width: 640, height: 460, z: 1 },
  relationships: { x: 130, y: 60, width: 520, height: 420, z: 1 },
  maps: { x: 180, y: 100, width: 560, height: 440, z: 1 },
  sheetApprovals: { x: 220, y: 110, width: 440, height: 420, z: 1 },
  theme: { x: 240, y: 140, width: 420, height: 480, z: 1 },
  combat: { x: 200, y: 80, width: 520, height: 500, z: 1 },
};

// Builds the layout a brand-new desktop (or "Reset layout") starts from,
// scaled to the viewport it's actually opening on. Every window starts
// hidden; the position/size below is only what a window gets the first time
// something (a desktop icon, the Start Menu, a taskbar toggle) opens it,
// before the user has ever dragged or resized it themselves.
export function createDefaultLayout(
  viewport: Viewport = REFERENCE_VIEWPORT,
): LayoutMap {
  const scale = layoutScale(viewport);
  return Object.fromEntries(
    Object.entries(BASE_LAYOUT).map(([id, base]) => [
      id,
      {
        x: Math.round(base.x * scale.x),
        y: Math.round(base.y * scale.y),
        width: Math.round(base.width * scale.x),
        height: Math.round(base.height * scale.y),
        hidden: true,
        z: base.z,
      },
    ]),
  );
}

export const DEFAULT_LAYOUT: LayoutMap = createDefaultLayout();
