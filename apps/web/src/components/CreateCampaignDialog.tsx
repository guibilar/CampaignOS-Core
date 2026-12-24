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

import type { MyScenariosQuery } from "../gql/graphql";
import {
  CreateCampaignDocument,
  CreateCampaignFromScenarioDocument,
} from "../gql/graphql";
import { MAX_DESCRIPTION_LENGTH, MAX_NAME_LENGTH } from "../lib/fieldLimits";
import { formatGraphQLError } from "../lib/graphqlError";
import { COMBAT_MODE_OPTIONS } from "../lib/combatModeOptions";
import { KNOWN_SYSTEMS, systemName } from "../lib/knownSystems";
import {
  CAMPAIGN_FEATURE_TOGGLES,
  systemUnavailableFeatureHint,
  systemUnavailableWindowIds,
} from "../lib/windowCatalog";
import styles from "./CreateCampaignDialog.module.css";

export interface CreateCampaignDialogProps {
  open: boolean;
  onClose: () => void;
  onCreated: () => void;
  // The user's scenario presets, offered as starting points. Optional so
  // callers without a scenario list (none today) degrade to a blank-only
  // dialog.
  scenarios?: MyScenariosQuery["myScenarios"];
  // Pre-selects a scenario when the dialog opens — the dashboard's
  // "New campaign" action on a scenario row.
  initialScenarioId?: string | null;
}

export function CreateCampaignDialog({
  open,
  onClose,
  onCreated,
  scenarios = [],
  initialScenarioId = null,
}: CreateCampaignDialogProps) {
  const titleId = useId();
  const [{ error: createError, fetching: creating }, createCampaign] =
    useMutation(CreateCampaignDocument);
  const [
    { error: fromScenarioError, fetching: cloning },
    createCampaignFromScenario,
  ] = useMutation(CreateCampaignFromScenarioDocument);
  const [sourceScenarioId, setSourceScenarioId] = useState(
    open ? (initialScenarioId ?? "") : "",
  );
  // Each opening mounts a fresh <Form> (keyed on this counter), which is
  // what returns every uncontrolled field to its default. It used to call
  // formRef.current.reset() from an effect instead, and that also reset the
  // controlled "Start from" <Select>: React sets `option.selected`, never
  // `defaultSelected`, so the reset snapped the DOM back to "Blank campaign"
  // while state still held the seeded scenario — the dialog showed Blank,
  // Create cloned the scenario, and picking Blank fired no change event.
  // A remount renders the select straight from state, so the two agree.
  const [formGeneration, setFormGeneration] = useState(0);
  // The blank-campaign system pick, controlled so the Combat toggle can grey
  // itself out for a system with no combat rules. Reset with the form.
  const [systemId, setSystemId] = useState("");
  const unavailableWindows = new Set(
    systemUnavailableWindowIds(systemId || null),
  );
  const unavailableHint = systemUnavailableFeatureHint(systemId || null);
  // Re-seed the picker each time the dialog opens (the dashboard's
  // "New campaign from this scenario" action changes the seed between
  // opens). Adjusted during render, not in an effect — the sanctioned
  // derive-state-from-props pattern.
  const [prevOpen, setPrevOpen] = useState(open);
  if (prevOpen !== open) {
    setPrevOpen(open);
    if (open) {
      setSourceScenarioId(initialScenarioId ?? "");
      setSystemId("");
      setFormGeneration((generation) => generation + 1);
    }
  }
  const openRef = useRef(open);

  useEffect(() => {
    openRef.current = open;
  }, [open]);

  const sourceScenario =
    scenarios.find((scenario) => scenario.id === sourceScenarioId) ?? null;
  const error = sourceScenario ? fromScenarioError : createError;
  const fetching = creating || cloning;

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();

    const form = event.currentTarget;
    const data = new FormData(form);
    const name = String(data.get("name") ?? "").trim();
    const description = String(data.get("description") ?? "").trim();

    if (sourceScenario) {
      // Everything except identity comes from the scenario server-side —
      // features, combat mode, system, and all the prep content.
      const result = await createCampaignFromScenario({
        // Exactly what the box holds: it is prefilled with the scenario's
        // description, so an empty box means "no description" and the server
        // respects that (only an omitted one inherits the scenario's).
        input: {
          scenarioId: sourceScenario.id,
          name,
          description,
        },
      });

      if (!openRef.current) {
        return;
      }

      if (result.data?.createCampaignFromScenario) {
        // Remount rather than form.reset(): a reset would desync the
        // controlled "Start from" select (see formGeneration above).
        setFormGeneration((generation) => generation + 1);
        onCreated();
      }
      return;
    }

    // A greyed-out toggle submits nothing; it is left on (the default) so a
    // later system that offers it starts with it enabled.
    const disabledWindows = CAMPAIGN_FEATURE_TOGGLES.filter(
      (entry) =>
        !unavailableWindows.has(entry.id) && !data.get(`window-${entry.id}`),
    ).map((entry) => entry.id);
    const combatMode = String(data.get("combatMode") ?? "AUTOMATED") as
      "AUTOMATED" | "MANUAL";

    const result = await createCampaign({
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

    if (result.data?.createCampaign) {
      // Remount rather than form.reset(), which would desync the controlled
      // selects (see formGeneration above).
      setSystemId("");
      setFormGeneration((generation) => generation + 1);
      onCreated();
    }
  }

  return (
    <Modal open={open} onClose={onClose} labelledBy={titleId}>
      <h2 id={titleId}>New campaign</h2>
      <Form key={formGeneration} onSubmit={handleSubmit}>
        <FormError>{formatGraphQLError(error)}</FormError>
        {scenarios.length > 0 ? (
          <FormField label="Start from" htmlFor="campaign-start-from">
            <Select
              id="campaign-start-from"
              value={sourceScenarioId}
              onChange={(event) => setSourceScenarioId(event.target.value)}
            >
              <option value="">Blank campaign</option>
              {scenarios.map((scenario) => {
                const system = systemName(scenario.systemId);
                return (
                  <option key={scenario.id} value={scenario.id}>
                    {system ? `${scenario.name} — ${system}` : scenario.name}
                  </option>
                );
              })}
            </Select>
            {sourceScenario ? (
              <p className={styles.combatModeHint}>
                Entities, notes, maps, timeline, theme, sound library and
                settings are copied from the scenario.
              </p>
            ) : null}
          </FormField>
        ) : null}
        <FormField label="Name" htmlFor="campaign-name">
          {/* Not keyed on the scenario: remounting threw away a name typed
              before "Start from" was changed. An uncontrolled input follows
              its default value only until the user edits it, so this
              prefills an untouched field and leaves a typed name alone. */}
          <Input
            id="campaign-name"
            name="name"
            maxLength={MAX_NAME_LENGTH}
            defaultValue={sourceScenario ? sourceScenario.name : ""}
            required
          />
        </FormField>
        <FormField label="Description" htmlFor="campaign-description">
          {/* Prefilled from the scenario the same way Name is, so what Create
              sends is what the owner sees — the empty box used to be quietly
              replaced by the scenario's description server-side. */}
          <Textarea
            id="campaign-description"
            name="description"
            rows={4}
            maxLength={MAX_DESCRIPTION_LENGTH}
            defaultValue={sourceScenario?.description ?? ""}
          />
        </FormField>
        {sourceScenario ? null : (
          <>
            <div className={styles.features}>
              <p className={styles.featuresLabel}>
                Features (uncheck what this campaign doesn&apos;t need)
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
            <FormField label="Game system" htmlFor="campaign-system">
              <Select
                id="campaign-system"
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
            <FormField label="Combat mode" htmlFor="campaign-combat-mode">
              <Select
                id="campaign-combat-mode"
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
                Controls how the Combat window resolves actions for this
                campaign. Switch to Manual for house rules or a different
                system&apos;s combat.
              </p>
            </FormField>
          </>
        )}
        <FormActions>
          <Button type="button" variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" disabled={fetching}>
            Create
          </Button>
        </FormActions>
      </Form>
    </Modal>
  );
}
