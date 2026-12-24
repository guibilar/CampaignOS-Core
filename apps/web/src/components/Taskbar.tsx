import { useMemo } from "react";
import type { LucideIcon } from "lucide-react";
import { AudioLines, Keyboard } from "lucide-react";
import { Badge, Icon } from "@campaignos/ui";

import { ThemePresetMenu } from "./ThemePresetMenu";
import { TrayButton } from "./TrayButton";
import { TrayClock } from "./TrayClock";
import { TrayTimerPill } from "./TrayTimerPill";

import type { CampaignRole } from "../gql/graphql";
import { ROLE_LABELS } from "../lib/campaignRoles";
import type { PersonalThemeOverride } from "../hooks/useCampaignTheme";
import { useRovingTabIndex } from "../hooks/useRovingTabIndex";
import {
  THEME_ICON,
  THEME_LABEL,
  useThemePreference,
} from "../hooks/useThemePreference";
import type { TimerTrayState } from "./TimerTrayWidget";
import { TrayConnectionPill } from "./TrayConnectionPill";
import type { ConnectionStatus } from "../lib/connectionStatus";
import { useWindowBadges } from "../hooks/useWindowBadges";
import { WindowBadge } from "./WindowBadge";
import styles from "./Taskbar.module.css";

export type TaskState = "active" | "open" | "minimized";

export interface TaskbarItem {
  id: string;
  title: string;
  icon?: LucideIcon;
  state: TaskState;
}

export interface TaskbarProps {
  items: TaskbarItem[];
  role?: CampaignRole;
  startOpen: boolean;
  onStartToggle: () => void;
  // Clicking a task button focuses it, minimizes it if it is already focused,
  // or restores it if it is minimized — the caller owns which, since only it
  // knows the window state.
  onTaskClick: (id: string) => void;
  // Omitted on the mobile shell, which shows one panel at a time and has no
  // desktop to peek at.
  onShowDesktop?: () => void;
  // KAN-142's personal theme override. Omitted where there's no campaign
  // theme to override (there's always one here — CampaignDesktopPage is the
  // only place this renders — but optional keeps this prop symmetric with
  // onShowDesktop above and painless to omit in tests).
  personalThemeOverride?: PersonalThemeOverride | null;
  onPersonalThemeOverrideChange?: (next: PersonalThemeOverride | null) => void;
  // Forwarded to ThemePresetMenu — narrows the personal-override picker to
  // this campaign's own system, same as ThemeSettingsWindow.
  systemId?: string | null;
  // KAN-142/143's media player widget (CampaignDesktopPage) reports here
  // when its collapsed tray icon should show; Taskbar owns rendering the
  // actual button so the widget's pill lives in the tray rather than
  // floating as its own fixed element. Omitted entirely hides the slot,
  // same convention as onShowDesktop/onPersonalThemeOverrideChange above.
  soundboardVisible?: boolean;
  // The subscription socket's health, read by CampaignDesktopPage and rendered
  // here so it sits beside the other tray readouts. Optional like the rest:
  // omitted, the slot simply does not appear — which is what keeps every
  // existing Taskbar test untouched.
  connection?: ConnectionStatus;
  onSoundboardToggle?: () => void;
  // The timer pill, reported by TimerTrayWidget (mounted in
  // CampaignDesktopPage) whenever a timer is running — the same
  // widget-owns-the-data / tray-owns-the-button split as the media player
  // above. Null means nothing is running, so no pill. Clicking it expands the
  // widget's own panel.
  timerTray?: TimerTrayState | null;
  onTimerTrayToggle?: () => void;
  // KAN-206's keyboard-shortcuts panel. A tray button rather than a catalog
  // window: it documents the shell, so it shouldn't take a desktop icon and a
  // start-menu tile next to the windows a campaign is actually run from.
  // Omitted hides the slot, same convention as the props above — MobileDesktop
  // has no keyboard shortcuts to show.
  shortcutsOpen?: boolean;
  onShortcutsToggle?: () => void;
}

// The desktop shell's persistent bar: start button, one button per open
// window, and the tray. Purely presentational — CampaignDesktopPage builds
// the item list and hands it in (mobile has its own MobileStatusBar/
// MobileNavBar pair instead).
export function Taskbar({
  items,
  role,
  startOpen,
  onStartToggle,
  onTaskClick,
  onShowDesktop,
  personalThemeOverride,
  onPersonalThemeOverrideChange,
  systemId,
  soundboardVisible,
  onSoundboardToggle,
  timerTray,
  onTimerTrayToggle,
  shortcutsOpen = false,
  onShortcutsToggle,
  connection,
}: TaskbarProps) {
  const { mode, cycle } = useThemePreference();
  // One tab stop for the whole strip, arrows between the buttons — otherwise
  // tabbing past the taskbar means pressing Tab once per open window.
  const badges = useWindowBadges();
  const taskIds = useMemo(() => items.map((item) => item.id), [items]);
  const tasks = useRovingTabIndex({ ids: taskIds });

  return (
    <div className={styles.bar}>
      <button
        type="button"
        className={styles.start}
        // Lets the start menu tell "clicked outside" from "clicked the
        // button that toggles me" without reaching for a ref across
        // components.
        data-start
        aria-expanded={startOpen}
        aria-haspopup="dialog"
        onClick={onStartToggle}
      >
        <span className={styles.sigil} aria-hidden="true">
          {/* The mark from public/favicon.svg, inline so it takes the
              theme's contrast colour instead of the brand blue. */}
          <svg viewBox="0 0 48 48" width="16" height="16" fill="currentColor">
            <path
              fillRule="evenodd"
              d="M24 3 42.19 13.5v21L24 45 5.81 34.5v-21ZM9.88 15.85v16.3L24 40.3l14.12-8.15v-16.3L24 7.7Z"
            />
            <circle cx="24" cy="24" r="8.4" />
          </svg>
        </span>
        <span className={styles.startLabel}>CampaignOS</span>
      </button>

      <div className={styles.divider} aria-hidden="true" />

      <div
        className={styles.tasks}
        role="toolbar"
        aria-label="Open windows"
        aria-orientation="horizontal"
        onKeyDown={tasks.handleKeyDown}
      >
        {items.map((item) => (
          <button
            key={item.id}
            type="button"
            className={styles.task}
            data-state={item.state}
            // Lets a window being rolled down hand its focus here.
            data-task-window-id={item.id}
            // Pressed reads as "this window is the one you're looking at",
            // which is exactly what the active state means here.
            aria-pressed={item.state === "active"}
            title={item.title}
            onClick={() => onTaskClick(item.id)}
            {...tasks.itemProps(item.id)}
          >
            {item.icon ? (
              <Icon icon={item.icon} size={15} aria-hidden="true" />
            ) : null}
            <span className={styles.taskLabel}>{item.title}</span>
            {/* Chat can be *minimized* and still receiving — the feed lives
                above the window now — so a taskbar button is a real place for
                an unread count, not just the desktop icon. After the label so
                the accessible name reads "Chat, 3 unread messages". */}
            <WindowBadge
              badge={badges[item.id]}
              noun="messages"
              placement="inline"
            />
          </button>
        ))}
      </div>

      <div className={styles.divider} aria-hidden="true" />

      <div className={styles.tray}>
        {role ? (
          <Badge variant="accent" caps title="Your role in this campaign">
            {ROLE_LABELS[role]}
          </Badge>
        ) : null}
        {onShortcutsToggle ? (
          <TrayButton
            title="Keyboard shortcuts"
            aria-label="Keyboard shortcuts"
            aria-pressed={shortcutsOpen}
            onClick={onShortcutsToggle}
          >
            <Icon icon={Keyboard} size={15} aria-hidden="true" />
          </TrayButton>
        ) : null}
        <TrayButton
          title={THEME_LABEL[mode]}
          aria-label={THEME_LABEL[mode]}
          onClick={cycle}
        >
          <Icon icon={THEME_ICON[mode]} size={15} aria-hidden="true" />
        </TrayButton>
        {onPersonalThemeOverrideChange ? (
          <ThemePresetMenu
            personalThemeOverride={personalThemeOverride}
            onChange={onPersonalThemeOverrideChange}
            placement="up"
            systemId={systemId}
          />
        ) : null}
        {onSoundboardToggle && soundboardVisible ? (
          <TrayButton
            title="Soundscape"
            aria-label="Expand soundboard"
            onClick={onSoundboardToggle}
          >
            <Icon icon={AudioLines} size={15} aria-hidden="true" />
          </TrayButton>
        ) : null}
        {onTimerTrayToggle && timerTray ? (
          <TrayTimerPill timerTray={timerTray} onToggle={onTimerTrayToggle} />
        ) : null}
        {connection ? (
          <TrayConnectionPill
            phase={connection.phase}
            resumes={connection.resumes}
          />
        ) : null}

        <TrayClock variant="taskbar" />
        {onShowDesktop ? (
          <button
            type="button"
            className={styles.peek}
            title="Show desktop"
            aria-label="Show desktop"
            onClick={onShowDesktop}
          />
        ) : null}
      </div>
    </div>
  );
}
