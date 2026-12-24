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

import type { CombatMode, UpdateCampaignInput } from "../gql/graphql";
import {
  ArchiveCampaignDocument,
  CopyCampaignAsScenarioDocument,
  UpdateCampaignDocument,
} from "../gql/graphql";
import { MAX_DESCRIPTION_LENGTH, MAX_NAME_LENGTH } from "../lib/fieldLimits";
import { formatGraphQLError } from "../lib/graphqlError";
import { COMBAT_MODE_OPTIONS } from "../lib/combatModeOptions";
import { KNOWN_SYSTEMS } from "../lib/knownSystems";
import {
  CAMPAIGN_FEATURE_TOGGLES,
  systemUnavailableFeatureHint,
  systemUnavailableWindowIds,
} from "../lib/windowCatalog";
import styles from "./ManageCampaignModal.module.css";

export interface ManageCampaignModalProps {
  open: boolean;
  campaign: {
    id: string;
    name: string;
    description?: string | null;
    disabledWindows?: string[];
    combatMode?: CombatMode;
    combatTurnSeconds?: number;
    requireSheetApproval?: boolean;
    systemId?: string | null;
    kind?: "CAMPAIGN" | "SCENARIO";
  };
  onClose: () => void;
  onUpdated: () => void;
  onArchived: () => void;
  // Fired after the campaign's prep is copied into a new scenario, so the
  // caller can refresh its scenario list.
  onCopiedAsScenario?: () => void;
}

interface OpenedSettings {
  name: string;
  description: string | null;
  disabledWindows: ReadonlySet<string>;
  combatMode: CombatMode;
  combatTurnSeconds: number;
  requireSheetApproval: boolean;
  systemId: string | null;
}

// Exactly what the form's defaultValues show, normalized the way handleSubmit
// reads the fields back, so an untouched field compares equal.
function openedSettings(
  campaign: ManageCampaignModalProps["campaign"],
): OpenedSettings {
  return {
    name: campaign.name.trim(),
    description: campaign.description?.trim() || null,
    disabledWindows: new Set(campaign.disabledWindows ?? []),
    combatMode: campaign.combatMode ?? "AUTOMATED",
    combatTurnSeconds: campaign.combatTurnSeconds ?? 0,
    requireSheetApproval: campaign.requireSheetApproval ?? false,
    systemId: campaign.systemId ?? null,
  };
}

export function ManageCampaignModal({
  open,
  campaign,
  onClose,
  onUpdated,
  onArchived,
  onCopiedAsScenario,
}: ManageCampaignModalProps) {
  const titleId = useId();
  const [{ error, fetching }, updateCampaign] = useMutation(
    UpdateCampaignDocument,
  );
  const [{ error: archiveError, fetching: archiving }, archiveCampaign] =
    useMutation(ArchiveCampaignDocument);
  const [{ error: copyError, fetching: copying }, copyCampaignAsScenario] =
    useMutation(CopyCampaignAsScenarioDocument);
  const [confirmingArchive, setConfirmingArchive] = useState(false);
  const [copyingAsScenario, setCopyingAsScenario] = useState(false);
  const [scenarioName, setScenarioName] = useState("");
  const isScenario = campaign.kind === "SCENARIO";
  const disabledWindows = new Set(campaign.disabledWindows ?? []);
  const openRef = useRef(open);

  // The settings the form was last reset to — what the owner is looking at.
  // Save sends only what differs from these, so a field left alone never
  // overwrites a change someone else saved while the modal sat open. Re-taken
  // on each opening (and for a different campaign), adjusted during render —
  // the derive-state-from-props pattern. Keyed on the campaign's id, not the
  // object: any refetch of the campaigns list hands over a new object for the
  // same campaign, and resetting on that wiped whatever the owner had typed
  // but not saved.
  const [openedWith, setOpenedWith] = useState(() => openedSettings(campaign));
  // The system picked in the form, tracked so the copy below can warn about
  // what a change clears before the owner saves it.
  const [selectedSystemId, setSelectedSystemId] = useState(
    campaign.systemId ?? "",
  );
  const [formGeneration, setFormGeneration] = useState(0);
  const unavailableWindows = new Set(
    systemUnavailableWindowIds(selectedSystemId || null),
  );
  const unavailableHint = systemUnavailableFeatureHint(
    selectedSystemId || null,
  );
  const resetKey = open ? campaign.id : null;
  const [prevResetKey, setPrevResetKey] = useState(resetKey);
  if (prevResetKey !== resetKey) {
    setPrevResetKey(resetKey);
    if (resetKey !== null) {
      setOpenedWith(openedSettings(campaign));
      setSelectedSystemId(campaign.systemId ?? "");
      // A fresh <Form> (keyed on this) returns every uncontrolled field to
      // its default. form.reset() can't be used: it would also snap the
      // controlled system <Select> back to its first option while state
      // still held the campaign's system (see CreateCampaignDialog).
      setFormGeneration((generation) => generation + 1);
    }
  }

  useEffect(() => {
    openRef.current = open;
  }, [open]);

  function handleClose() {
    setConfirmingArchive(false);
    setCopyingAsScenario(false);
    onClose();
  }

  async function handleCopyAsScenario() {
    const result = await copyCampaignAsScenario({
      input: { campaignId: campaign.id, name: scenarioName.trim() },
    });

    if (!openRef.current) {
      return;
    }

    if (result.data?.copyCampaignAsScenario) {
      setCopyingAsScenario(false);
      onCopiedAsScenario?.();
    }
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();

    const form = event.currentTarget;
    const data = new FormData(form);
    const name = String(data.get("name") ?? "").trim();
    const description = String(data.get("description") ?? "").trim();
    const combatMode = String(data.get("combatMode") ?? "AUTOMATED") as
      "AUTOMATED" | "MANUAL";
    const systemId = String(data.get("systemId") ?? "") || null;
    // A blank field means "this table doesn't time turns", same as 0 — the
    // number input can be cleared, and Number("") is 0, so this is only
    // guarding against a non-numeric value reaching the mutation as NaN.
    const rawTurnSeconds = Number(data.get("combatTurnSeconds") ?? 0);
    const combatTurnSeconds = Number.isFinite(rawTurnSeconds)
      ? Math.max(0, Math.floor(rawTurnSeconds))
      : 0;
    const opened = openedWith;

    const input: UpdateCampaignInput = { id: campaign.id };
    if (name !== opened.name) input.name = name;
    if ((description || null) !== opened.description) {
      input.description = description || null;
    }
    // Only the toggles the owner actually flipped, applied over the latest
    // list this modal knows about — re-sending every box would also undo a
    // feature someone else switched since the modal opened.
    // A toggle greyed out for the chosen system submits nothing, so it isn't
    // read at all: its stored state is kept for a later system that offers it.
    const flipped = CAMPAIGN_FEATURE_TOGGLES.filter(
      (entry) =>
        !unavailableWindows.has(entry.id) &&
        !data.get(`window-${entry.id}`) !==
          opened.disabledWindows.has(entry.id),
    );
    if (flipped.length > 0) {
      const next = new Set(campaign.disabledWindows ?? []);
      for (const entry of flipped) {
        if (data.get(`window-${entry.id}`)) next.delete(entry.id);
        else next.add(entry.id);
      }
      input.disabledWindows = CAMPAIGN_FEATURE_TOGGLES.map(
        (entry) => entry.id,
      ).filter((id) => next.has(id));
    }
    if (combatMode !== opened.combatMode) input.combatMode = combatMode;
    if (combatTurnSeconds !== opened.combatTurnSeconds) {
      input.combatTurnSeconds = combatTurnSeconds;
    }
    // A scenario has no players, so the checkbox isn't rendered for one —
    // and an absent field reads as false, which would switch off a setting
    // the scenario carries into every campaign made from it.
    if (!isScenario) {
      const requireSheetApproval = Boolean(data.get("requireSheetApproval"));
      if (requireSheetApproval !== opened.requireSheetApproval) {
        input.requireSheetApproval = requireSheetApproval;
      }
    }
    if (systemId !== opened.systemId) input.systemId = systemId;

    if (Object.keys(input).length === 1) {
      // Nothing changed — no write, so nothing can be reverted.
      onUpdated();
      return;
    }

    const result = await updateCampaign({ input });

    if (!openRef.current) {
      return;
    }

    if (result.data?.updateCampaign) {
      onUpdated();
    }
  }

  async function handleArchive() {
    const result = await archiveCampaign({ id: campaign.id });

    if (!openRef.current) {
      return;
    }

    if (result.data?.archiveCampaign) {
      setConfirmingArchive(false);
      onArchived();
    }
  }

  return (
    <Modal open={open} onClose={handleClose} labelledBy={titleId}>
      <h2 id={titleId}>{isScenario ? "Manage scenario" : "Manage campaign"}</h2>
      <Form key={formGeneration} onSubmit={handleSubmit}>
        <FormError>{formatGraphQLError(error)}</FormError>
        <FormField label="Name" htmlFor="manage-campaign-name">
          <Input
            id="manage-campaign-name"
            name="name"
            defaultValue={campaign.name}
            maxLength={MAX_NAME_LENGTH}
            required
          />
        </FormField>
        <FormField label="Description" htmlFor="manage-campaign-description">
          <Textarea
            id="manage-campaign-description"
            name="description"
            defaultValue={campaign.description ?? ""}
            rows={4}
            maxLength={MAX_DESCRIPTION_LENGTH}
          />
        </FormField>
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
                defaultChecked={!disabledWindows.has(entry.id)}
                disabled={unavailableWindows.has(entry.id)}
              />
            ))}
          </div>
          {unavailableHint ? (
            <p className={styles.combatModeHint}>{unavailableHint}</p>
          ) : null}
        </div>
        <FormField label="Game system" htmlFor="manage-campaign-system">
          <Select
            id="manage-campaign-system"
            name="systemId"
            value={selectedSystemId}
            onChange={(event) => setSelectedSystemId(event.target.value)}
          >
            <option value="">None (core only)</option>
            {KNOWN_SYSTEMS.map((system) => (
              <option key={system.id} value={system.id}>
                {system.name}
              </option>
            ))}
          </Select>
          <p className={styles.combatModeHint}>
            Which RPG system this campaign runs. It can only change while no
            entity uses the current system&apos;s types — change their type or
            delete them first.
          </p>
          {(selectedSystemId || null) !== openedWith.systemId ? (
            <p className={styles.confirmText} role="status">
              Saving switches the game system. The current system&apos;s shared
              state — a combat encounter in progress, for one — is cleared and
              won&apos;t come back if you switch back, and its theme and timer
              sound revert to the defaults.
            </p>
          ) : null}
        </FormField>
        <FormField label="Combat mode" htmlFor="manage-campaign-combat-mode">
          <Select
            id="manage-campaign-combat-mode"
            name="combatMode"
            defaultValue={campaign.combatMode ?? "AUTOMATED"}
          >
            {COMBAT_MODE_OPTIONS.map((mode) => (
              <option key={mode.value} value={mode.value}>
                {mode.label}
              </option>
            ))}
          </Select>
          <p className={styles.combatModeHint}>
            Controls how the Combat window resolves actions for this campaign.
            Switch to Manual for house rules or a different system&apos;s
            combat.
          </p>
        </FormField>
        {isScenario ? null : (
          <div className={styles.features}>
            <Checkbox
              name="requireSheetApproval"
              label="Require approval for player sheet changes"
              defaultChecked={campaign.requireSheetApproval ?? false}
            />
            <p className={styles.combatModeHint}>
              When on, a player&apos;s edits to their own character sheet
              (level-ups, stat adjustments) wait in the Sheet Approvals window
              until a storyteller approves them. Description and portrait
              changes always apply directly.
            </p>
          </div>
        )}
        <FormField
          label="Combat turn length (seconds)"
          htmlFor="manage-campaign-turn-seconds"
        >
          <Input
            id="manage-campaign-turn-seconds"
            name="combatTurnSeconds"
            type="number"
            min={0}
            max={3600}
            defaultValue={campaign.combatTurnSeconds ?? 0}
          />
          <p className={styles.combatModeHint}>
            Pre-fills this campaign&apos;s round clock in the Timers window. 0
            for a table that doesn&apos;t put a clock on turns. Changing it
            leaves an existing round clock alone.
          </p>
        </FormField>
        <FormActions>
          <Button type="button" variant="secondary" onClick={handleClose}>
            Cancel
          </Button>
          <Button type="submit" disabled={fetching}>
            Save
          </Button>
        </FormActions>
      </Form>

      <div className={styles.archiveSection}>
        {isScenario ? null : copyingAsScenario ? (
          <>
            <FormError>{formatGraphQLError(copyError)}</FormError>
            <p className={styles.confirmText}>
              Copies this campaign&apos;s prep — entities, notes, maps,
              timeline, theme, sound library — into a reusable scenario.
              Players, sessions, rolls and chat stay behind.
            </p>
            <FormField label="Scenario name" htmlFor="copy-as-scenario-name">
              <Input
                id="copy-as-scenario-name"
                value={scenarioName}
                maxLength={MAX_NAME_LENGTH}
                onChange={(event) => setScenarioName(event.target.value)}
              />
            </FormField>
            <FormActions>
              <Button
                type="button"
                variant="text"
                onClick={() => setCopyingAsScenario(false)}
              >
                Never mind
              </Button>
              <Button
                type="button"
                onClick={handleCopyAsScenario}
                disabled={copying || !scenarioName.trim()}
              >
                Copy as scenario
              </Button>
            </FormActions>
          </>
        ) : (
          <Button
            type="button"
            variant="secondary"
            onClick={() => {
              // Cut to the field's limit: maxLength doesn't truncate a value
              // set from code, and a 250-character campaign name plus the
              // suffix would otherwise be refused by the server.
              setScenarioName(
                `${campaign.name} scenario`.slice(0, MAX_NAME_LENGTH),
              );
              setCopyingAsScenario(true);
            }}
          >
            Copy as scenario
          </Button>
        )}

        {confirmingArchive ? (
          <>
            <FormError>{formatGraphQLError(archiveError)}</FormError>
            <p className={styles.confirmText}>
              Archive &quot;{campaign.name}&quot;? It will disappear from the
              dashboard and can&apos;t be reopened.
            </p>
            <FormActions>
              <Button
                type="button"
                variant="text"
                onClick={() => setConfirmingArchive(false)}
              >
                Never mind
              </Button>
              <Button
                type="button"
                variant="destructive"
                onClick={handleArchive}
                disabled={archiving}
              >
                Confirm archive
              </Button>
            </FormActions>
          </>
        ) : (
          <Button
            type="button"
            variant="destructive"
            onClick={() => setConfirmingArchive(true)}
          >
            {isScenario ? "Archive scenario" : "Archive campaign"}
          </Button>
        )}
      </div>
    </Modal>
  );
}
