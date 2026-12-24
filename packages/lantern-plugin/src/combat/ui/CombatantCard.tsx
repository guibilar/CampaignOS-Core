import { useId, useState } from "react";
import type { CombatantCardSlotProps } from "@campaignos/plugin-sdk/ui";
import { Button, Meter, Select, type MeterBand } from "@campaignos/ui";
import { changeVigor, numberOf, vigorOf } from "../../sheets/attributes";
import { SkillCheckControls } from "../../ui/SkillCheckControls";
import styles from "../../ui/lantern.module.css";
import { vigorBand } from "../encounter";

const METER_BANDS: Record<string, MeterBand> = {
  unhurt: "healthy",
  hurt: "wounded",
  "badly hurt": "critical",
  down: "spent",
};

export function CombatantCard({
  combatantId,
  extensionValues,
  isWriter,
  isCurrentTurn,
  participant,
  participants,
  onUpdateCombatant,
  onRollDice,
}: CombatantCardSlotProps) {
  const id = useId();
  const [targetId, setTargetId] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // A masked combatant arrives with a word and no numbers.
  if (participant.vitalsBand !== null) {
    return <p>Vigor: {participant.vitalsBand}</p>;
  }

  const vigor = vigorOf(extensionValues);
  const max = numberOf(extensionValues.vigorMax);
  const harm = numberOf(extensionValues.harm);
  const others = participants.filter((p) => p.combatantId !== combatantId);

  async function change(targetCombatantId: string, amount: number) {
    if (!onUpdateCombatant) return;
    setBusy(true);
    setError(null);
    try {
      await onUpdateCombatant(targetCombatantId, (latest) =>
        changeVigor(latest, amount),
      );
    } catch {
      setError("The change was not saved.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className={styles.sheet}>
      <p>
        Vigor {vigor} / {max}
      </p>
      <Meter
        label="Vigor"
        fraction={max > 0 ? vigor / max : 0}
        band={METER_BANDS[vigorBand(vigor, max)]!}
        value={{ now: vigor, min: 0, max }}
      />
      {isWriter ? (
        <div className={styles.row}>
          <Button
            aria-label="Lose 1 vigor"
            disabled={busy || vigor <= 0}
            onClick={() => void change(combatantId, -1)}
          >
            −1
          </Button>
          <Button
            aria-label="Recover 1 vigor"
            disabled={busy || vigor >= max}
            onClick={() => void change(combatantId, 1)}
          >
            +1
          </Button>
        </div>
      ) : null}
      {isWriter && isCurrentTurn ? (
        <>
          <SkillCheckControls
            values={extensionValues}
            onRollDice={onRollDice}
          />
          <div className={styles.row}>
            <label htmlFor={`${id}-target`}>Target</label>
            <Select
              id={`${id}-target`}
              value={targetId}
              onChange={(event) => setTargetId(event.target.value)}
            >
              <option value="">Choose a target</option>
              {others.map((other) => (
                <option key={other.combatantId} value={other.combatantId}>
                  {other.entityName}
                </option>
              ))}
            </Select>
            <Button
              disabled={
                busy ||
                harm <= 0 ||
                !others.some((other) => other.combatantId === targetId)
              }
              onClick={() => void change(targetId, -harm)}
            >
              Deal {harm} harm
            </Button>
          </div>
        </>
      ) : null}
      {error ? <p role="alert">{error}</p> : null}
    </div>
  );
}
