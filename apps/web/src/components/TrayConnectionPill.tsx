import { useEffect, useState } from "react";
import { CloudOff, RefreshCw, TriangleAlert, Unplug } from "lucide-react";
import { Icon } from "@campaignos/ui";

import type { ConnectionPhase } from "../lib/connectionStatus";
import styles from "./TrayConnectionPill.module.css";

/**
 * How long the socket must stay down before the table is told about it.
 *
 * Reconnection is usually instant, and a pill that blinks on every brief blip
 * teaches people to ignore it — which is the opposite of the point. It also
 * covers the ordinary lazy close: graphql-ws drops the socket when the last
 * subscription goes away, and the next one reopens it, with nothing wrong.
 */
const ANNOUNCE_AFTER_MS = 2_000;

/**
 * How long "Reconnected" stays up. Long enough to explain the re-read that just
 * happened, short enough not to become furniture.
 */
const REASSURE_FOR_MS = 3_000;

export interface TrayConnectionPillProps {
  phase: ConnectionPhase;
  /** ConnectionStatus.resumes — bumping it is what "we just came back" means. */
  resumes: number;
  /** What the stopped state's Reload does; a full page reload by default. */
  onReload?: () => void;
}

function reloadPage(): void {
  window.location.reload();
}

/**
 * Says whether live updates are actually arriving.
 *
 * Without this the only evidence of a dead socket is data that stopped moving,
 * which reads as "the app is stale" and is answered with a page refresh. That
 * refresh is what this whole area exists to demote from a habit back to a last
 * resort, and it cannot be demoted while the alternative is invisible.
 *
 * Silent while connected, which is almost always: this is an exception
 * reporter, not a status readout. Presentational like the rest of the tray —
 * CampaignDesktopPage reads the store and passes the state down, the same split
 * TrayTimerPill uses.
 */
export function TrayConnectionPill({
  phase,
  resumes,
  onReload = reloadPage,
}: TrayConnectionPillProps) {
  const down = phase === "reconnecting" || phase === "offline";
  const degraded = phase === "degraded";
  const [announced, setAnnounced] = useState(false);
  const [reassuring, setReassuring] = useState(false);

  // Both flags are adjusted during render rather than in an effect — React's
  // documented pattern for state that follows a changed input, and the same
  // idiom EntityWindow's OverviewTab and the plugin sheets use. Doing it in an
  // effect would mean a synchronous setState on every transition, and a
  // cascading second render for each.
  const [prevDown, setPrevDown] = useState(down);
  if (down !== prevDown) {
    setPrevDown(down);
    setAnnounced(false);
  }

  // A reconnection is worth mentioning even though it succeeded: something was
  // missed, every window has just re-read, and content changing under the
  // reader with no explanation is its own small mystery.
  const [prevResumes, setPrevResumes] = useState(resumes);
  if (resumes !== prevResumes) {
    setPrevResumes(resumes);
    setReassuring(true);
  }

  useEffect(() => {
    if (!down) {
      return;
    }

    const timer = setTimeout(() => setAnnounced(true), ANNOUNCE_AFTER_MS);

    return () => clearTimeout(timer);
  }, [down]);

  useEffect(() => {
    if (!reassuring) {
      return;
    }

    const timer = setTimeout(() => setReassuring(false), REASSURE_FOR_MS);

    return () => clearTimeout(timer);
  }, [reassuring]);

  if (down && announced) {
    const offline = phase === "offline";

    return (
      <span
        className={styles.pill}
        data-state={offline ? "offline" : "reconnecting"}
        // A live region rather than a title: a screen reader user has no way to
        // discover a pill that appeared silently, and this is exactly the kind
        // of thing they would otherwise learn about by reading stale numbers.
        role="status"
      >
        <Icon
          icon={offline ? CloudOff : RefreshCw}
          size={13}
          aria-hidden="true"
        />
        <span className={styles.label}>
          {offline ? "Offline" : "Reconnecting…"}
        </span>
      </span>
    );
  }

  // Shown at once rather than after ANNOUNCE_AFTER_MS: reaching this state
  // already took a run of failed reconnections (or one a retry cannot fix),
  // so "Reconnecting…" would now be a promise the socket is not keeping. The
  // client may still recover in the background, and the pill clears itself if
  // it does; Reload is the quick way back.
  if (phase === "stopped") {
    return (
      <span className={styles.pill} data-state="stopped" role="status">
        <Icon icon={Unplug} size={13} aria-hidden="true" />
        <span className={styles.label}>Live updates stopped</span>
        <button type="button" className={styles.action} onClick={onReload}>
          Reload
        </button>
      </span>
    );
  }

  // Not a wait — nothing is going to reconnect. Some channel was refused and
  // stays refused until this view is rebuilt, so say that rather than spin.
  if (degraded) {
    return (
      <span className={styles.pill} data-state="degraded" role="status">
        <Icon icon={TriangleAlert} size={13} aria-hidden="true" />
        <span className={styles.label}>
          Some updates paused — reload to restore
        </span>
      </span>
    );
  }

  if (reassuring) {
    return (
      <span className={styles.pill} data-state="resumed" role="status">
        <Icon icon={RefreshCw} size={13} aria-hidden="true" />
        <span className={styles.label}>Reconnected</span>
      </span>
    );
  }

  return null;
}
