import type { FormEvent } from "react";
import { useEffect, useId, useRef, useState } from "react";
import { useMutation } from "urql";
import {
  Button,
  Checkbox,
  Form,
  FormActions,
  FormError,
  FormField,
  Input,
  Modal,
  Select,
  Textarea,
} from "@campaignos/ui";

import { CreateScenarioDocument } from "../gql/graphql";
import { MAX_DESCRIPTION_LENGTH, MAX_NAME_LENGTH } from "../lib/fieldLimits";
import { formatGraphQLError } from "../lib/graphqlError";
import { COMBAT_MODE_OPTIONS } from "../lib/combatModeOptions";
import { KNOWN_SYSTEMS } from "../lib/knownSystems";
import {
  CAMPAIGN_FEATURE_TOGGLES,
  systemUnavailableFeatureHint,
  systemUnavailableWindowIds,
} from "../lib/windowCatalog";
import styles from "./CreateCampaignDialog.module.css";

export interface CreateScenarioDialogProps {
  open: boolean;
  onClose: () => void;
  // Receives the new scenario workspace's id so the caller can jump
  // straight into setup.
  onCreated: (scenarioId: string) => void;
}

export function CreateScenarioDialog({
  open,
  onClose,
  onCreated,
}: CreateScenarioDialogProps) {
  const titleId = useId();
  const [{ error, fetching }, createScenario] = useMutation(
    CreateScenarioDocument,
  );
  const openRef = useRef(open);
  // Each opening mounts a fresh <Form> (keyed on this), returning every
  // uncontrolled field to its default; form.reset() would also snap the
  // controlled system <Select> to its first option while state disagreed.
  const [formGeneration, setFormGeneration] = useState(0);
  // Controlled so the Combat toggle can grey itself out for a system with no
  // combat rules.
  const [systemId, setSystemId] = useState("");
  const [prevOpen, setPrevOpen] = useState(open);
  if (prevOpen !== open) {
    setPrevOpen(open);
    if (open) {
      setSystemId("");
      setFormGeneration((generation) => generation + 1);
    }
  }
  const unavailableWindows = new Set(
    systemUnavailableWindowIds(systemId || null),
  );
  const unavailableHint = systemUnavailableFeatureHint(systemId || null);

  useEffect(() => {
    openRef.current = open;
  }, [open]);

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();

    const form = event.currentTarget;
    const data = new FormData(form);
    const name = String(data.get("name") ?? "").trim();
    const description = String(data.get("description") ?? "").trim();
    // A greyed-out toggle submits nothing; it is left on (the default) so a
    // later system that offers it starts with it enabled.
    const disabledWindows = CAMPAIGN_FEATURE_TOGGLES.filter(
      (entry) =>
        !unavailableWindows.has(entry.id) && !data.get(`window-${entry.id}`),
    ).map((entry) => entry.id);
    const combatMode = String(data.get("combatMode") ?? "AUTOMATED") as
      "AUTOMATED" | "MANUAL";

    const result = await createScenario({
      input: {
        name,
        description: description || null,
        disabledWindows,
        combatMode,
        systemId: systemId || null,
      },
    });

    if (!openRef.current) {
      return;
    }

    if (result.data?.createScenario) {
      setSystemId("");
      setFormGeneration((generation) => generation + 1);
      onCreated(result.data.createScenario.id);
    }
  }

  return (
    <Modal open={open} onClose={onClose} labelledBy={titleId}>
      <h2 id={titleId}>New scenario</h2>
      <Form key={formGeneration} onSubmit={handleSubmit}>
        <FormError>{formatGraphQLError(error)}</FormError>
        <FormField label="Name" htmlFor="scenario-name">
          <Input
            id="scenario-name"
            name="name"
            maxLength={MAX_NAME_LENGTH}
            required
          />
        </FormField>
        <FormField label="Description" htmlFor="scenario-description">
          <Textarea
            id="scenario-description"
            name="description"
            rows={4}
            maxLength={MAX_DESCRIPTION_LENGTH}
          />
        </FormField>
        <div className={styles.features}>
          <p className={styles.featuresLabel}>
            Features (uncheck what this scenario doesn&apos;t need)
          </p>
          <div className={styles.featuresList}>
            {CAMPAIGN_FEATURE_TOGGLES.map((entry) => (
              <Checkbox
                key={entry.id}
                name={`window-${entry.id}`}
                label={entry.title}
                defaultChecked
                disabled={unavailableWindows.has(entry.id)}
              />
            ))}
          </div>
          {unavailableHint ? (
            <p className={styles.combatModeHint}>{unavailableHint}</p>
          ) : null}
        </div>
        <FormField label="Game system" htmlFor="scenario-system">
          <Select
            id="scenario-system"
            name="systemId"
            value={systemId}
            onChange={(event) => setSystemId(event.target.value)}
          >
            <option value="">None (core only)</option>
            {KNOWN_SYSTEMS.map((system) => (
              <option key={system.id} value={system.id}>
                {system.name}
              </option>
            ))}
          </Select>
        </FormField>
        <FormField label="Combat mode" htmlFor="scenario-combat-mode">
          <Select
            id="scenario-combat-mode"
            name="combatMode"
            defaultValue="AUTOMATED"
          >
            {COMBAT_MODE_OPTIONS.map((mode) => (
              <option key={mode.value} value={mode.value}>
                {mode.label}
              </option>
            ))}
          </Select>
          <p className={styles.combatModeHint}>
            Controls how the Combat window resolves actions for campaigns
            started from this scenario. Switch to Manual for house rules or a
            different system&apos;s combat.
          </p>
        </FormField>
        <FormActions>
          <Button type="submit" disabled={fetching}>
            Create and open
          </Button>
        </FormActions>
      </Form>
    </Modal>
  );
}
