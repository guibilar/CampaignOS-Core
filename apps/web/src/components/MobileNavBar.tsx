import { ArrowLeft, Circle, Square } from "lucide-react";
import { Icon } from "@campaignos/ui";

import styles from "./MobileNavBar.module.css";

export interface MobileNavBarProps {
  backEnabled: boolean;
  recentsActive: boolean;
  onBack: () => void;
  onHome: () => void;
  onRecents: () => void;
}

// The classic Android 3-button nav, replacing Taskbar on mobile: Back
// (contextual — dims when there's nowhere to go back to), Home (always
// returns to the app grid), Recents (the task switcher). No task list and
// no start button here — those are MobileHome's and MobileRecents' job.
export function MobileNavBar({
  backEnabled,
  recentsActive,
  onBack,
  onHome,
  onRecents,
}: MobileNavBarProps) {
  return (
    <div className={styles.bar} role="group" aria-label="Navigation">
      <button
        type="button"
        className={styles.button}
        disabled={!backEnabled}
        title="Back"
        aria-label="Back"
        onClick={onBack}
      >
        <Icon icon={ArrowLeft} size={20} aria-hidden="true" />
      </button>
      <button
        type="button"
        className={styles.button}
        title="Home"
        aria-label="Home"
        onClick={onHome}
      >
        <Icon icon={Circle} size={18} aria-hidden="true" />
      </button>
      <button
        type="button"
        className={styles.button}
        data-active={recentsActive}
        title="Recent apps"
        aria-label="Recent apps"
        aria-pressed={recentsActive}
        onClick={onRecents}
      >
        <Icon icon={Square} size={17} aria-hidden="true" />
      </button>
    </div>
  );
}
