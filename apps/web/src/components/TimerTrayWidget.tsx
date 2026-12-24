import { forwardRef, useEffect, useImperativeHandle, useState } from "react";
import { ChevronDown, Timer as TimerIcon } from "lucide-react";
import { Badge, IconButton, cx, Meter } from "@campaignos/ui";

import { useCampaignTimers } from "../hooks/useCampaignTimers";
import {
  displaySecondsAt,
  pickMostUrgent,
  progressAt,
  urgencyAt,
  meterBandFor,
} from "../lib/campaignTimers";
import { describeDuration, formatDuration } from "../lib/duration";
import { MobileTopSheet } from "./MobileTopSheet";
import styles from "./TimerTrayWidget.module.css";

export interface TimerTrayWidgetProps {
  campaignId: string;
  /**
   * Desktop: the floating panel beside the media player, expand state owned
   * here. Mobile: a MobileTopSheet whose open state is owned by
   * CampaignDesktopPage (the shared MobileSheet value) so it coordinates
   * with the other sheets — same split as SoundboardWidget.
   */
  variant?: "desktop" | "mobile";
  mobileOpen?: boolean;
  onMobileOpenChange?: (open: boolean) => void;
  /**
   * Fires whenever the tray pill should show or hide. Taskbar (and
   * MobileStatusBar) own rendering the actual tray button; this widget only
   * reports when it has something worth showing, exactly like
   * SoundboardWidget.
   */
  onTrayChange?: (state: TimerTrayState | null) => void;
}

export interface TimerTrayState {
  label: string;
  reading: string;
  description: string;
  urgency: ReturnType<typeof urgencyAt>;
}

export interface TimerTrayWidgetHandle {
  expand: () => void;
  collapse: () => void;
}

/**
 * The always-visible half of the timers feature.
 *
 * Deliberately NOT a windowCatalog entry, for the same reason as
 * SoundboardWidget: DesktopBoard unmounts a minimized window's content, and a
 * timer the whole table is watching must not vanish because one player rolled
 * their Timers window down to the taskbar. Mounted unconditionally in
 * CampaignDesktopPage instead, owning its own expand/collapse state.
 *
 * (Correctness wouldn't actually break if it unmounted — the reading is
 * derived from `startedAt`, so it would come back right. Visibility is the
 * point: a countdown nobody can see is not doing its job.)
 */
export const TimerTrayWidget = forwardRef<
  TimerTrayWidgetHandle,
  TimerTrayWidgetProps
>(function TimerTrayWidget(
  {
    campaignId,
    variant = "desktop",
    mobileOpen = false,
    onMobileOpenChange,
    onTrayChange,
  },
  ref,
) {
  const [expanded, setExpanded] = useState(false);
  const { timers, serverNowMs } = useCampaignTimers(campaignId);

  // On mobile the open state lives with the page's MobileSheet value; the
  // widget's own `expanded` only drives the desktop panel.
  const open = variant === "mobile" ? mobileOpen : expanded;

  function openPanel() {
    if (variant === "mobile") {
      onMobileOpenChange?.(true);
    } else {
      setExpanded(true);
    }
  }

  function closePanel() {
    if (variant === "mobile") {
      onMobileOpenChange?.(false);
    } else {
      setExpanded(false);
    }
  }

  useImperativeHandle(ref, () => ({
    expand: openPanel,
    collapse: closePanel,
  }));

  const running = timers.filter((timer) => timer.state === "RUNNING");
  const featured = pickMostUrgent(timers, serverNowMs);

  const trayState: TimerTrayState | null = featured
    ? {
        label: featured.label,
        reading: formatDuration(displaySecondsAt(featured, serverNowMs)),
        description: `${featured.label}: ${describeDuration(
          displaySecondsAt(featured, serverNowMs),
        )}`,
        urgency: urgencyAt(featured, serverNowMs),
      }
    : null;

  // Serialized rather than compared by identity: this object is rebuilt every
  // tick (4×/sec), so an identity check would notify the taskbar on every
  // frame. The reading only changes once a second, which is the cadence the
  // tray actually needs to redraw at.
  const traySignature = trayState ? JSON.stringify(trayState) : null;

  useEffect(() => {
    onTrayChange?.(traySignature ? JSON.parse(traySignature) : null);
    // onTrayChange is re-created every render on the caller's side (not
    // memoized), so only a genuine change should notify — same reasoning as
    // SoundboardWidget's trayVisible effect.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [traySignature]);

  // When the last running timer stops while the panel is open, the panel
  // vanishes below — but the open flag used to stay set, so the next timer
  // anyone started popped the panel (or the mobile sheet) back open over
  // whatever this person was doing. Close it for real instead.
  const nothingRunning = running.length === 0;
  useEffect(() => {
    if (open && nothingRunning) {
      closePanel();
    }
    // closePanel reads only props/setters; re-running on its identity would
    // just repeat the same no-op.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, nothingRunning]);

  // Nothing running and nothing expanded: render nothing at all rather than an
  // empty panel. The Timers window is where you go to start one.
  if (!open || running.length === 0) {
    return null;
  }

  const list = (
    <ul className={styles.list}>
      {running.map((timer) => {
        const seconds = displaySecondsAt(timer, serverNowMs);
        const urgency = urgencyAt(timer, serverNowMs);
        const progress = progressAt(timer, serverNowMs);

        return (
          <li key={timer.id} className={styles.item}>
            <div className={styles.itemHead}>
              <span className={styles.itemLabel}>{timer.label}</span>
              {timer.mode === "ROUND" ? (
                <Badge variant="accent" size="sm">
                  Round {timer.roundNumber}
                </Badge>
              ) : null}
              <span
                className={cx(styles.reading, styles[urgency])}
                aria-label={`${timer.label}: ${describeDuration(seconds)}`}
              >
                {formatDuration(seconds)}
              </span>
            </div>
            {/* No label on the Meter: the reading above already announces
                this timer's remaining time, and a second voice saying "42
                percent" is noise, not access. */}
            {progress !== null ? (
              <Meter
                className={styles.track}
                fraction={progress}
                band={meterBandFor(urgency)}
              />
            ) : null}
          </li>
        );
      })}
    </ul>
  );

  // Unlike SoundboardWidget there is no iframe to keep alive, so the
  // mobile face can simply be the MobileTopSheet component — remounting the
  // list is free (readings derive from startedAt).
  if (variant === "mobile") {
    return (
      <MobileTopSheet open title="Timers" onClose={closePanel}>
        {list}
      </MobileTopSheet>
    );
  }

  return (
    <div className={styles.panel} role="group" aria-label="Running timers">
      <div className={styles.header}>
        <span className={styles.title}>
          <TimerIcon size={14} aria-hidden="true" />
          Timers
        </span>
        <IconButton
          icon={ChevronDown}
          label="Collapse timers"
          variant="ghost"
          onClick={closePanel}
        />
      </div>

      {list}
    </div>
  );
});
