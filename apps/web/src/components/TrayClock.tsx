import { useClock } from "../hooks/useClock";
import styles from "./TrayClock.module.css";

export interface TrayClockProps {
  // The two bars genuinely size the clock differently: the taskbar's tray is
  // a fixed 34px row, the status bar's follows --statusbar-height and runs a
  // point smaller so it fits the slim strip.
  variant: "taskbar" | "statusbar";
}

// The time-over-date stack both shell bars end their tray with, off the one
// shared useClock tick.
export function TrayClock({ variant }: TrayClockProps) {
  const { time, date } = useClock();

  return (
    <div className={styles.clock} data-variant={variant}>
      <span className={styles.clockTime}>{time}</span>
      <span className={styles.clockDate}>{date}</span>
    </div>
  );
}
