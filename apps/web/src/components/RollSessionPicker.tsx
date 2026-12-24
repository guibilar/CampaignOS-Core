import { Combobox } from "@campaignos/ui";
import type { ComboboxOption } from "@campaignos/ui";

import type { RollTargetSession } from "../lib/rollComposerDefaults";
import styles from "./RollSessionPicker.module.css";

export interface RollSessionPickerProps {
  // Unique per surface: two pickers can be on screen at once (the Dice Rolls
  // window and a character sheet), and a shared id breaks the label wiring.
  id: string;
  liveSessions: RollTargetSession[];
  chosenSessionId: string | null;
  onChoose: (sessionId: string | null) => void;
  // A line under the field, e.g. why the choice is being asked for.
  hint?: string;
}

// Which live session a writer's rolls go to, when more than one is
// IN_PROGRESS (see resolveRollSession). One component for every surface that
// can roll — the Dice Rolls window, the mobile drawer, the Combat window and a
// character sheet — because the choice itself is shared (rollSessionChoice)
// and a surface without it left the Storyteller unable to roll at all: the
// refusal pointed at the Dice Rolls window, which an Owner may have turned
// off.
export function RollSessionPicker({
  id,
  liveSessions,
  chosenSessionId,
  onChoose,
  hint,
}: RollSessionPickerProps) {
  const options: ComboboxOption[] = [
    ...(chosenSessionId ? [] : [{ id: "", label: "Choose a session…" }]),
    ...liveSessions.map((session) => ({
      id: session.id,
      label: `Session #${session.sessionNumber}${
        session.visibility === "PRIVATE" ? " (private)" : ""
      }`,
    })),
  ];
  return (
    <div className={styles.picker} data-testid="roll-session-picker">
      <Combobox
        id={id}
        aria-label="Session"
        className={styles.field}
        value={chosenSessionId ?? ""}
        onChange={(value) => onChoose(value || null)}
        options={options}
      />
      {hint ? <p className={styles.hint}>{hint}</p> : null}
    </div>
  );
}
