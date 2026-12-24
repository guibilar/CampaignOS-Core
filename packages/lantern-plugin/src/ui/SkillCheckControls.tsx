import { useId, useState } from "react";
import type { EntityFieldValue } from "@campaignos/plugin-sdk";
import type { RollDiceInput, RollDiceResult } from "@campaignos/plugin-sdk/ui";
import { Button, Select } from "@campaignos/ui";
import { DIFFICULTIES, LIGHT_BONUS, skillCheckRoll } from "../dice/skillCheck";
import { ATTRIBUTES, numberOf } from "../sheets/attributes";
import styles from "./lantern.module.css";

interface Props {
  values: Record<string, EntityFieldValue>;
  onRollDice: (input: RollDiceInput) => Promise<RollDiceResult>;
  /** Pays for the Light bonus. Without it, Light can't be spent here. */
  onSpendLight?: () => Promise<void>;
}

export function SkillCheckControls({
  values,
  onRollDice,
  onSpendLight,
}: Props) {
  const id = useId();
  const [difficulty, setDifficulty] = useState<number>(12);
  const [spentLight, setSpentLight] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const canSpend = onSpendLight !== undefined && numberOf(values.light) > 0;
  const spending = spentLight && canSpend;

  async function roll(attribute: (typeof ATTRIBUTES)[number]["key"]) {
    setBusy(true);
    setError(null);
    try {
      await onRollDice(
        skillCheckRoll({
          attribute,
          rating: numberOf(values[attribute]),
          difficulty,
          spentLight: spending,
        }),
      );
      if (spending) {
        await onSpendLight();
        setSpentLight(false);
      }
    } catch {
      setError("The check could not be completed.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className={styles.checks}>
      <label htmlFor={`${id}-difficulty`}>Difficulty</label>
      <Select
        id={`${id}-difficulty`}
        value={difficulty}
        onChange={(event) => setDifficulty(Number(event.target.value))}
      >
        {DIFFICULTIES.map((option) => (
          <option key={option.value} value={option.value}>
            {option.label} ({option.value})
          </option>
        ))}
      </Select>
      {canSpend ? (
        <label>
          <input
            type="checkbox"
            checked={spentLight}
            onChange={(event) => setSpentLight(event.target.checked)}
          />{" "}
          Spend 1 Light (+{LIGHT_BONUS})
        </label>
      ) : null}
      <div className={styles.row}>
        {ATTRIBUTES.map(({ key, label }) => (
          <Button key={key} disabled={busy} onClick={() => void roll(key)}>
            Roll {label} +{numberOf(values[key])}
          </Button>
        ))}
      </div>
      {error ? <p role="alert">{error}</p> : null}
    </div>
  );
}
