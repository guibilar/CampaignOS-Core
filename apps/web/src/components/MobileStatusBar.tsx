import { useEffect, useState } from "react";
import { AudioLines, Dices } from "lucide-react";
import { Badge, Icon } from "@campaignos/ui";

import { ThemePresetMenu } from "./ThemePresetMenu";
import { TrayButton } from "./TrayButton";
import { TrayClock } from "./TrayClock";
import { TrayConnectionPill } from "./TrayConnectionPill";
import type { ConnectionStatus } from "../lib/connectionStatus";
import { TrayTimerPill } from "./TrayTimerPill";
import type { CampaignRole } from "../gql/graphql";
import { useLatestDiceRoll } from "../hooks/useLatestDiceRoll";
import { ROLE_LABELS } from "../lib/campaignRoles";
import { TIER_ALERT_LABELS } from "../lib/diceRollTiers";
import type { PersonalThemeOverride } from "../hooks/useCampaignTheme";
import {
  THEME_ICON,
  THEME_LABEL,
  useThemePreference,
} from "../hooks/useThemePreference";
import type { TimerTrayState } from "./TimerTrayWidget";
import { formatRollNotation } from "../lib/diceRollFormat";
import { describeRoll } from "../lib/pluginUI";
import styles from "./MobileStatusBar.module.css";

export interface MobileStatusBarProps {
  campaignId: string;
  role?: CampaignRole;
  personalThemeOverride?: PersonalThemeOverride | null;
  onPersonalThemeOverrideChange?: (next: PersonalThemeOverride | null) => void;
  // Forwarded to ThemePresetMenu — narrows the personal-override picker to
  // this campaign's own system, same as Taskbar/ThemeSettingsWindow.
  systemId?: string | null;
  soundboardVisible?: boolean;
  onSoundboardToggle?: () => void;
  // The timer pill, reported by TimerTrayWidget (mounted in
  // CampaignDesktopPage) whenever a timer is running — the same
  // widget-owns-the-data / tray-owns-the-button split as the media player
  // above. Null means nothing is running, so no pill. Clicking it expands the
  // widget's own panel.
  timerTray?: TimerTrayState | null;
  // The subscription socket's health; see Taskbar for the same slot.
  connection?: ConnectionStatus;
  onTimerTrayToggle?: () => void;
}

// How long a roll takes over the status bar before it fades back to the
// normal controls. Long enough to read a roll, short enough to not sit in
// the way of the clock/role chip for the rest of the session.
const ROLL_BANNER_MS = 4000;

// Android's status bar: a slim strip pinned above the home screen, an open
// app, or Recents alike — the one thing that doesn't change as the mobile
// shell switches screens. Holds the same controls Taskbar's tray does on
// desktop (clock, role, theme, media player); there's no task-switching
// content here since that's what Recents is for.
//
// It also doubles as a heads-up notification for dice rolls: every roll in
// the campaign — including your own, same as DiceRollFeedbackListener's
// sound and haptic —
// briefly takes over the bar with who rolled what and the result before
// fading back to the normal controls, so a roll is visible no matter which
// screen (home/app/recents) you're looking at.
export function MobileStatusBar({
  campaignId,
  role,
  personalThemeOverride,
  onPersonalThemeOverrideChange,
  systemId,
  soundboardVisible,
  onSoundboardToggle,
  timerTray,
  connection,
  onTimerTrayToggle,
}: MobileStatusBarProps) {
  const { mode, cycle } = useThemePreference();

  // Shared with DiceRollFeedbackListener, which fires the sound and haptic
  // for the same event — one subscription, one reading of it.
  const roll = useLatestDiceRoll(campaignId);
  // Kept around after the banner fades so the crossfade has something to
  // read from — only `bannerVisible` actually drives whether it's shown.
  const [lastRoll, setLastRoll] = useState(roll);
  const [bannerVisible, setBannerVisible] = useState(false);

  // Applying an incoming subscription push is "subscribe for updates from an
  // external system, calling setState when it changes" — the case
  // react-hooks/set-state-in-effect itself calls out as fine, but still
  // flags because these setState calls sit directly in the effect body
  // rather than a nested callback (see SoundboardWidget's identical note).
  useEffect(() => {
    if (!roll) {
      return;
    }
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setLastRoll(roll);
    setBannerVisible(true);
    const timer = setTimeout(() => setBannerVisible(false), ROLL_BANNER_MS);
    return () => clearTimeout(timer);
  }, [roll]);

  const rollerName = lastRoll?.roller?.user.displayName ?? "Someone";
  const notation = lastRoll
    ? formatRollNotation(lastRoll.groups, lastRoll.modifier)
    : "";
  // What the rolling plugin says this roll was — null for an ad hoc roll,
  // in which case the banner stays neutrally styled and falls back to the
  // roll's own note. That note is always prose now: a roll with structure to
  // report carries it in metadata, so no encoded payload can reach the
  // banner (which is exactly what used to happen for every roll kind the old
  // classifier didn't cover).
  const described = lastRoll ? describeRoll(lastRoll, systemId) : null;
  const outcome = described?.description.tier ?? null;
  const rollTitle =
    described?.description.summary || lastRoll?.label?.trim() || notation;
  const rollDetail = described?.description.detail ?? notation;

  return (
    <div className={styles.bar}>
      {/* inert while the banner covers them: invisible controls otherwise
          stay in the tab order and keep taking focus. */}
      <div
        className={styles.controls}
        data-hidden={bannerVisible}
        inert={bannerVisible}
      >
        {role ? (
          <Badge
            variant="accent"
            size="sm"
            caps
            title="Your role in this campaign"
          >
            {ROLE_LABELS[role]}
          </Badge>
        ) : null}

        <div className={styles.spacer} />

        {connection ? (
          <TrayConnectionPill
            phase={connection.phase}
            resumes={connection.resumes}
          />
        ) : null}
        {onTimerTrayToggle && timerTray ? (
          <TrayTimerPill timerTray={timerTray} onToggle={onTimerTrayToggle} />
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
        {onPersonalThemeOverrideChange ? (
          <ThemePresetMenu
            personalThemeOverride={personalThemeOverride}
            onChange={onPersonalThemeOverrideChange}
            placement="down"
            systemId={systemId}
          />
        ) : null}
        <TrayButton
          title={THEME_LABEL[mode]}
          aria-label={THEME_LABEL[mode]}
          onClick={cycle}
        >
          <Icon icon={THEME_ICON[mode]} size={15} aria-hidden="true" />
        </TrayButton>

        <TrayClock variant="statusbar" />
      </div>

      {lastRoll ? (
        // Tapping the banner dismisses it and hands the strip straight back
        // to the controls. Without this, in a busy fight (a roll every few
        // seconds) a tap meant for the timer pill or the soundboard landed on
        // the banner, counted as a tap on the bar, and opened the dice drawer
        // instead. stopPropagation keeps it from reaching that bar handler.
        // Pointer-only on purpose: keyboard users never reach the banner (it
        // is a live region, not a control) and it fades on its own.
        // eslint-disable-next-line jsx-a11y/click-events-have-key-events, jsx-a11y/no-noninteractive-element-interactions
        <div
          className={styles.rollBanner}
          data-hidden={!bannerVisible}
          onClick={(event) => {
            event.stopPropagation();
            setBannerVisible(false);
          }}
          data-outcome={outcome ?? undefined}
          role="status"
          aria-live="polite"
        >
          <Icon icon={Dices} size={16} aria-hidden="true" />
          <span className={styles.rollText}>
            <strong>{rollerName}</strong> rolled {rollTitle}
            {rollDetail ? (
              <span className={styles.rollDetail}> ({rollDetail})</span>
            ) : null}
          </span>
          {outcome ? (
            <span className={styles.rollOutcome}>
              {TIER_ALERT_LABELS[outcome]}
            </span>
          ) : null}
          <span className={styles.rollTotal}>{lastRoll.total}</span>
        </div>
      ) : null}
    </div>
  );
}
