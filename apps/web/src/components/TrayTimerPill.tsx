import { Timer as TimerIcon } from "lucide-react";
import { Icon } from "@campaignos/ui";

import { TrayButton } from "./TrayButton";
import type { TimerTrayState } from "./TimerTrayWidget";
import styles from "./TrayTimerPill.module.css";

export interface TrayTimerPillProps {
  timerTray: TimerTrayState;
  onToggle: () => void;
}

// The running-timer pill both shell bars show in their tray, reported by
// TimerTrayWidget. Wider than the icon-only tray buttons because it carries
// a live reading, and colour-coded off the shared gauge ramp so a table can
// catch a turn about to lapse without reading the digits.
export function TrayTimerPill({ timerTray, onToggle }: TrayTimerPillProps) {
  return (
    <TrayButton
      className={styles.timerPill}
      title={timerTray.label}
      aria-label={`${timerTray.description}. Show timers.`}
      data-urgency={timerTray.urgency}
      onClick={onToggle}
    >
      <Icon icon={TimerIcon} size={13} aria-hidden="true" />
      <span className={styles.timerReading}>{timerTray.reading}</span>
    </TrayButton>
  );
}
