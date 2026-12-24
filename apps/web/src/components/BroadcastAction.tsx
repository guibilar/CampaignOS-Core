import { useState } from "react";
import type { ReactNode } from "react";
import { Send, Users } from "lucide-react";
import { Button, FormError, Icon, OverflowMenu } from "@campaignos/ui";

import { ALL_PLAYERS_TARGET } from "../lib/broadcastTarget";
import type {
  BroadcastableMember,
  BroadcastTarget,
} from "../lib/broadcastTarget";
import { BroadcastTargetPicker } from "./BroadcastTargetPicker";
import styles from "./BroadcastAction.module.css";

export interface BroadcastActionProps {
  // Names the button and, with " target" appended, the picker inside it.
  label: string;
  // Distinguishes this instance's picker id when several are rendered at once
  // (one per open window).
  idPrefix: string;
  members: BroadcastableMember[];
  // Read before sending, when the push has a consequence the picker doesn't
  // convey — e.g. that a Storyteller-only event becomes public for everyone,
  // not just the one player named below it.
  warning?: ReactNode;
  fetching: boolean;
  // Undefined as well as null, because formatGraphQLError returns both.
  error: string | null | undefined;
  // Shown after the panel closes, in place of the panel. Past tense: it
  // reports what happened, not what will.
  successCopy: string;
  // Resolves true when the push actually went out. The caller owns the
  // mutation; this shell owns the target, the panel and the feedback.
  onSend: (target: BroadcastTarget) => Promise<boolean>;
  // Rendered above the picker — extra input this particular push takes.
  children?: ReactNode;
}

// The one "push this to a player's screen" trigger, behind an overflow menu:
// pick a recipient, send, see that it went.
//
// ForceOpenEntityAction and ForceOpenEventAction were parallel copies of this,
// each with a docblock explaining that it was a copy and that the third one
// should collapse them. Sharing an image is that third one, so here it is —
// {label, warning?, onSend, successCopy} is exactly the shape those comments
// specified. The three callers keep their own mutations, their own gating and
// their own copy; what they no longer keep is three versions of the panel.
export function BroadcastAction({
  label,
  idPrefix,
  members,
  warning,
  fetching,
  error,
  successCopy,
  onSend,
  children,
}: BroadcastActionProps) {
  const [target, setTarget] = useState<BroadcastTarget>(ALL_PLAYERS_TARGET);
  const [sent, setSent] = useState(false);

  async function handleSend(close: () => void) {
    setSent(false);
    setSent(await onSend(target));
    close();
  }

  return (
    <div className={styles.wrap}>
      <OverflowMenu label={label} icon={Users} variant="plain">
        {(close) => (
          <div className={styles.panel}>
            {warning ? <p className={styles.warning}>{warning}</p> : null}
            {children}
            <BroadcastTargetPicker
              id={`${idPrefix}-target`}
              aria-label={`${label} target`}
              members={members}
              value={target}
              onChange={setTarget}
              disabled={fetching}
            />
            <div className={styles.panelActions}>
              <Button
                type="button"
                disabled={fetching}
                onClick={() => handleSend(close)}
              >
                <Icon icon={Send} size={14} aria-hidden="true" />
                Send
              </Button>
              <Button type="button" variant="secondary" onClick={close}>
                Cancel
              </Button>
            </div>
          </div>
        )}
      </OverflowMenu>
      {/* Rendered outside the overflow panel — the panel closes on Send, but
          this feedback (from the click just made inside it) still needs to
          be visible afterward. */}
      {sent ? <span className={styles.success}>{successCopy}</span> : null}
      {error ? <FormError>{error}</FormError> : null}
    </div>
  );
}
