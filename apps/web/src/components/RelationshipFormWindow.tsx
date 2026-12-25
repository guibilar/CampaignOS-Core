import type { FormEvent } from "react";
import { useMemo, useState } from "react";
import { useMutation, useQuery } from "urql";
import { ArrowUpDown } from "lucide-react";
import {
  Checkbox,
  DestructiveConfirmActions,
  Form,
  FormError,
  FormField,
  IconButton,
  Input,
  Select,
  Textarea,
} from "@campaignos/ui";

import {
  CampaignDocument,
  CreateRelationshipDocument,
  DeleteRelationshipDocument,
  MeDocument,
  UpdateRelationshipDocument,
} from "../gql/graphql";
import { useAllEntities } from "../hooks/useAllEntities";
import { useAllRelationships } from "../hooks/useAllRelationships";
import type {
  RelationshipEndpoint,
  RelationshipVisibility,
} from "../gql/graphql";
import type { AddEditMode } from "../hooks/useAddEditWindow";
import { useLatestError } from "../hooks/useLatestError";
import { formatGraphQLError } from "../lib/graphqlError";
import {
  pluginRelationshipLabels,
  pluginRelationshipTypes,
} from "../lib/pluginUI";
import { relationshipTypeLabel } from "../lib/relationshipTypeLabel";
import {
  canonicalizeRelationshipType,
  suggestRelationshipTypes,
} from "../lib/relationshipTypeSuggestions";
import {
  useWindowChromeSync,
  useWindowUnsavedChanges,
} from "../lib/WindowChromeContext";
import { EntitySelectField } from "./EntitySelectField";
import styles from "./RelationshipFormWindow.module.css";

export interface RelationshipRow {
  id: string;
  // Null when this side is concealed and the viewer isn't a Storyteller
  // (KAN-134) — the form is writer-only, so in practice these are only ever
  // null transiently, never for a session actually rendering this form.
  sourceEntityId: string | null;
  targetEntityId: string | null;
  type: string;
  description?: string | null;
  visibility: RelationshipVisibility;
  recipientIds: string[];
  concealedEndpoint?: RelationshipEndpoint | null;
}

export interface RelationshipFormWindowProps {
  campaignId: string;
  mode: AddEditMode<RelationshipRow>;
  onSaved: () => void;
  onClose: () => void;
}

// Only Storytellers reach this form (createRelationship/updateRelationship
// are writer-only — KAN-41), so every level is authorable; unlike a note's
// visibility select there's no role to filter the options against.
const VISIBILITY_OPTIONS: Array<{
  value: RelationshipVisibility;
  label: string;
}> = [
  { value: "PUBLIC", label: "Public (anyone who sees both entities)" },
  { value: "STORYTELLER", label: "Storytellers only" },
  { value: "TARGETED", label: "Targeted at specific players" },
];

// "Fully revealed" is represented as null, not a fourth enum value — it's
// the absence of concealment, not a level of it (KAN-134). Editable in both
// create and edit mode, unlike source/target: setting this back to "Fully
// revealed" later *is* the reveal mechanic, no repoint needed.
const CONCEALMENT_OPTIONS: Array<{
  value: RelationshipEndpoint | "";
  label: string;
}> = [
  { value: "", label: "Fully revealed" },
  { value: "SOURCE", label: "Hide source identity" },
  { value: "TARGET", label: "Hide target identity" },
];

function sameIds(a: string[], b: string[]): boolean {
  return a.length === b.length && a.every((id) => b.includes(id));
}

// The Add/Edit form content for a single relationship edge — opened via
// useAddEditWindow, same pattern as MarkerFormWindow/TerritoryFormWindow.
// Source and target are editable in both modes: KAN-41 originally made them
// create-only and documented delete + recreate as the way to fix a mis-picked
// endpoint, but that discards the description, visibility, recipients and
// concealment authored alongside it, so UpdateRelationshipInput now carries
// both ids and the service repoints in place.
// No category restriction on either picker — unlike Marker/Territory
// (KAN-121/122), a Relationship connects any two entities regardless of
// category; the type suggestions below (KAN-123) are a hint, not a
// constraint — Relationship.type stays a free string (KAN-41) so future
// plugins can still define their own values.
export function RelationshipFormWindow({
  campaignId,
  mode,
  onSaved,
  onClose,
}: RelationshipFormWindowProps) {
  const [createState, createRelationship] = useMutation(
    CreateRelationshipDocument,
  );
  const [updateState, updateRelationship] = useMutation(
    UpdateRelationshipDocument,
  );
  const [deleteState, deleteRelationship] = useMutation(
    DeleteRelationshipDocument,
  );
  const [validationError, setValidationError] = useState<string | null>(null);
  // Any edit since the window opened — enough for the chrome to ask before
  // Escape or the title-bar X throws it away. Cancel still closes unprompted.
  const [edited, setEdited] = useState(false);
  useWindowUnsavedChanges(edited);
  // Two-step delete, matching MapFormWindow — the Trash button used to delete
  // on the first click, while the same action from the entity's Relationships
  // tab has always asked first. A Modal nested inside a Window is the one
  // shape to avoid here, so this confirms inline the way MapFormWindow does.
  const [confirmingDelete, setConfirmingDelete] = useState(false);

  const initial: Partial<RelationshipRow> | null =
    mode.mode === "edit" ? mode.item : (mode.initial ?? null);

  const [sourceEntityId, setSourceEntityId] = useState(
    initial?.sourceEntityId ?? "",
  );

  const [targetEntityId, setTargetEntityId] = useState(
    initial?.targetEntityId ?? "",
  );

  const [visibility, setVisibility] = useState<RelationshipVisibility>(
    initial?.visibility ?? "PUBLIC",
  );
  const [concealedEndpoint, setConcealedEndpoint] =
    useState<RelationshipEndpoint | null>(initial?.concealedEndpoint ?? null);
  const [recipientIds, setRecipientIds] = useState<string[]>(
    initial?.recipientIds ?? [],
  );

  // Visibility/Concealment/Recipients (KAN-156) start collapsed behind a
  // disclosure — the overwhelming majority of relationships are Public,
  // unconcealed, and untargeted, so these three shouldn't compete for
  // attention with Type/Description on every single relationship. In create
  // mode `initial` never carries a non-default value (KAN-154's
  // add-from-entity shortcut only seeds sourceEntityId), so this naturally
  // starts closed there; in edit mode it opens automatically whenever the
  // existing relationship actually has something non-default set, so it's
  // never hidden from whoever needs to change it.
  const hasNonDefaultVisibility =
    (initial?.visibility ?? "PUBLIC") !== "PUBLIC" ||
    Boolean(initial?.concealedEndpoint) ||
    (initial?.recipientIds?.length ?? 0) > 0;

  const [{ data: entitiesData }] = useAllEntities({
    campaignId,
    pause: !campaignId,
  });

  const [{ data: meData }] = useQuery({ query: MeDocument });
  const [{ data: campaignData }] = useQuery({
    query: CampaignDocument,
    variables: { id: campaignId },
    pause: !campaignId,
  });
  // Sourced for the type suggestions below. urql's document cache keys on
  // query + variables, so opening this form from the graph — which already
  // runs exactly this query — costs no extra request.
  const [{ data: campaignRelationshipsData }] = useAllRelationships({
    campaignId,
    pause: !campaignId,
  });

  const currentUserId = meData?.me?.id;
  // TARGETED needs players to target — meaningless in a scenario workspace,
  // so the option is hidden there (and the API rejects it anyway).
  const visibilityOptions =
    campaignData?.campaign?.kind === "SCENARIO"
      ? VISIBILITY_OPTIONS.filter((option) => option.value !== "TARGETED")
      : VISIBILITY_OPTIONS;
  // Target anyone in the campaign other than yourself — you already see the
  // edge you're authoring.
  const recipientOptions = (campaignData?.campaign?.members ?? []).filter(
    (member) => member.userId !== currentUserId,
  );
  // Same rule as NoteFormWindow: a stored recipient who has left the
  // campaign has no checkbox to untick, and sending them fails every save.
  // Filtered against every member rather than against the checkbox options:
  // the editor is left out of the options (above) but may still be a stored
  // recipient, and filtering them out silently dropped them on every save —
  // or, as the only recipient, blocked even a description-only edit.
  const campaignMembers = campaignData?.campaign?.members;
  const effectiveRecipientIds =
    campaignMembers != null
      ? recipientIds.filter((id) =>
          campaignMembers.some((member) => member.userId === id),
        )
      : recipientIds;
  const missingRecipients =
    visibility === "TARGETED" && effectiveRecipientIds.length === 0;

  function toggleRecipient(userId: string) {
    setRecipientIds((current) =>
      current.includes(userId)
        ? current.filter((id) => id !== userId)
        : [...current, userId],
    );
  }

  const campaignTypes = useMemo(
    () =>
      (campaignRelationshipsData?.relationships ?? []).map(
        (relationship) => relationship.type,
      ),
    [campaignRelationshipsData],
  );

  // Narrowed to this campaign's own declared system, same reasoning as
  // EntityFormWindow's type suggestions — a plugin's relationship vocabulary
  // isn't offered in a campaign that hasn't declared that plugin.
  const systemId = campaignData?.campaign?.systemId;
  const pluginTypes = useMemo(
    () => pluginRelationshipTypes(systemId),
    [systemId],
  );
  // The labels for those same types. Previously the global table, which read
  // a foreign plugin's wording back for a type both declare.
  const labelLookup = pluginRelationshipLabels(systemId);

  const suggestions = useMemo(() => {
    const entities = entitiesData?.entities ?? [];
    const source = entities.find((entity) => entity.id === sourceEntityId);
    const target = entities.find((entity) => entity.id === targetEntityId);
    return suggestRelationshipTypes({
      sourceCategory: source?.category,
      targetCategory: target?.category,
      campaignTypes,
      pluginTypes,
    });
  }, [
    entitiesData,
    sourceEntityId,
    targetEntityId,
    campaignTypes,
    pluginTypes,
  ]);

  // Forms have nothing to "refresh" — only the blocking loading state
  // applies while a save is in flight.
  useWindowChromeSync(
    createState.fetching || updateState.fetching || deleteState.fetching,
  );

  // Available in both modes now that endpoints are editable (KAN-155 added it
  // for create). Relies on EntitySelectField's Combobox path being controlled
  // by defaultValue (KAN-157) to actually move the displayed value; plain
  // state alone wouldn't budge an uncontrolled <select>.
  //
  // concealedEndpoint names a position, not an entity, so it flips with the
  // ends: otherwise swapping silently moves the concealment onto the other
  // entity and reveals the one that was hidden. A button click doesn't fire
  // the Form's onChange, so the swap marks the form edited itself.
  function handleSwap() {
    setSourceEntityId(targetEntityId);
    setTargetEntityId(sourceEntityId);
    setConcealedEndpoint((current) =>
      current === "SOURCE" ? "TARGET" : current === "TARGET" ? "SOURCE" : null,
    );
    setEdited(true);
  }

  async function handleDelete() {
    if (mode.mode !== "edit") {
      return;
    }
    const result = await deleteRelationship({ id: mode.item.id });
    if (result.data?.deleteRelationship) {
      onSaved();
      onClose();
    }
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setValidationError(null);

    const data = new FormData(event.currentTarget);
    const rawType = String(data.get("type") ?? "").trim();
    const description = String(data.get("description") ?? "").trim();

    // `required` alone doesn't stop a whitespace-only value (the browser
    // only checks the raw value is non-empty) — check the trimmed type
    // explicitly and surface it, instead of silently doing nothing.
    if (!rawType) {
      setValidationError("Type is required.");
      return;
    }

    // Fold onto the campaign's existing spelling when there is one, so typing
    // "ally" where "Ally" already exists doesn't mint a second type that the
    // graph then colours and filters separately.
    //
    // Deliberately the campaign's own vocabulary and not the full suggestion
    // list: folding onto a *plugin's* spelling would rewrite types nobody
    // asked to change — saving a description edit on a "MemberOf" edge would
    // silently rename it to the Lanternfall plugin's "MEMBER_OF".
    //
    // The edge being edited is left out of that vocabulary: otherwise it is
    // the "existing spelling" its own recasing folds back onto, and changing
    // "ally" to "Ally" saves "ally" again. Another edge using the old spelling
    // still pulls it back, which is the fold working as intended.
    const editingId = mode.mode === "edit" ? mode.item.id : null;
    const type = canonicalizeRelationshipType(
      rawType,
      (campaignRelationshipsData?.relationships ?? [])
        .filter((relationship) => relationship.id !== editingId)
        .map((relationship) => relationship.type),
    );

    if (missingRecipients) {
      setValidationError("Select at least one recipient.");
      return;
    }

    // Both endpoints are editable in both modes now, so these checks are no
    // longer create-only — an edit can repoint onto a blank or onto the
    // relationship's own other end just as easily.
    if (!sourceEntityId || !targetEntityId) {
      setValidationError("Source and target entities are required.");
      return;
    }
    if (sourceEntityId === targetEntityId) {
      setValidationError("Source and target must be different entities.");
      return;
    }

    if (mode.mode === "create") {
      const result = await createRelationship({
        input: {
          campaignId,
          sourceEntityId,
          targetEntityId,
          type,
          description: description || null,
          visibility,
          concealedEndpoint,
          ...(visibility === "TARGETED"
            ? { recipientIds: effectiveRecipientIds }
            : {}),
        },
      });
      if (result.data?.createRelationship) {
        onSaved();
        onClose();
      }
    } else {
      // Only send visibility/recipients when they changed, mirroring
      // NoteFormWindow — the service keeps existing recipients on an
      // unchanged level and drops them when the level moves.
      const visibilityUnchanged =
        visibility === mode.item.visibility &&
        (visibility !== "TARGETED" ||
          sameIds(effectiveRecipientIds, mode.item.recipientIds));
      const visibilityInput = visibilityUnchanged
        ? {}
        : {
            visibility,
            ...(visibility === "TARGETED"
              ? { recipientIds: effectiveRecipientIds }
              : {}),
          };
      // Same only-what-changed rule as visibility: an unmoved endpoint is
      // left out entirely rather than sent back at its current value, so the
      // service can tell "leave it alone" from "put it here".
      const endpointInput = {
        ...(sourceEntityId !== mode.item.sourceEntityId
          ? { sourceEntityId }
          : {}),
        ...(targetEntityId !== mode.item.targetEntityId
          ? { targetEntityId }
          : {}),
      };
      const endpointsMoved = Object.keys(endpointInput).length > 0;

      // Whenever the endpoints move, the concealment picker is sent as-is:
      // it names a side of the edge *as the form now shows it*. Left out, the
      // service's repoint would carry the old concealment along with its
      // entity — so re-picking Source=B/Target=A by hand with "Hide source"
      // still selected would hide A and reveal B, the opposite of what the
      // form showed. Unmoved endpoints keep the only-what-changed rule.
      const concealedEndpointInput =
        !endpointsMoved &&
        concealedEndpoint === (mode.item.concealedEndpoint ?? null)
          ? {}
          : { concealedEndpoint };

      // Type and description too: sending them back unchanged reverted a
      // description someone else saved meanwhile, and re-ran the type fold
      // on a save that never touched the type. Compared raw, before folding.
      const typeInput = rawType !== mode.item.type.trim() ? { type } : {};
      const descriptionInput =
        (description || null) !== (mode.item.description?.trim() || null)
          ? { description: description || null }
          : {};

      const result = await updateRelationship({
        input: {
          id: mode.item.id,
          ...typeInput,
          ...descriptionInput,
          ...endpointInput,
          ...visibilityInput,
          ...concealedEndpointInput,
        },
      });
      if (result.data?.updateRelationship) {
        onSaved();
        onClose();
      }
    }
  }

  const latestError = useLatestError(
    createState.error,
    updateState.error,
    deleteState.error,
  );
  const formError = validationError ?? formatGraphQLError(latestError);

  return (
    <Form onSubmit={handleSubmit} onChange={() => setEdited(true)}>
      <FormError>{formError}</FormError>
      <EntitySelectField
        campaignId={campaignId}
        id="relationship-source"
        name="sourceEntityId"
        label="Source"
        defaultValue={sourceEntityId}
        required
        promptSelection
        searchable
        onChange={(entityId) => {
          setSourceEntityId(entityId);
          // A Combobox pick fires no DOM change event for the Form to see.
          setEdited(true);
        }}
      />
      <div className={styles.swapRow}>
        <IconButton
          icon={ArrowUpDown}
          label="Swap source and target"
          variant="ghost"
          disabled={!sourceEntityId || !targetEntityId}
          onClick={handleSwap}
        />
      </div>
      <EntitySelectField
        campaignId={campaignId}
        id="relationship-target"
        name="targetEntityId"
        label="Target"
        defaultValue={targetEntityId}
        required
        promptSelection
        searchable
        onChange={(entityId) => {
          setTargetEntityId(entityId);
          setEdited(true);
        }}
      />
      <FormField label="Type" htmlFor="relationship-type">
        <Input
          id="relationship-type"
          name="type"
          list="relationship-type-suggestions"
          placeholder="e.g. Ally, MemberOf, Owns"
          defaultValue={initial?.type ?? ""}
          required
        />
        {/* The value stays the authored type — that's what gets stored, and
            picking a suggestion must not change it. The text beside it is how
            the rest of the app reads that type back, so a list of plugin
            constants isn't the only thing on offer here; it's dropped when it
            would just repeat the value. Typing the friendly wording by hand
            works too: canonicalizeRelationshipType folds "Member of" back onto
            an existing "MemberOf" rather than minting a second type. */}
        <datalist id="relationship-type-suggestions">
          {suggestions.map((suggestion) => {
            const label = relationshipTypeLabel(suggestion, labelLookup);
            return (
              <option key={suggestion} value={suggestion}>
                {label === suggestion ? undefined : label}
              </option>
            );
          })}
        </datalist>
      </FormField>
      <FormField label="Description" htmlFor="relationship-description">
        <Textarea
          id="relationship-description"
          name="description"
          defaultValue={initial?.description ?? ""}
          rows={3}
        />
      </FormField>
      <details
        className={styles.advancedDetails}
        open={hasNonDefaultVisibility}
      >
        <summary>Visibility &amp; concealment</summary>
        <FormField label="Visibility" htmlFor="relationship-visibility">
          <Select
            id="relationship-visibility"
            value={visibility}
            onChange={(event) =>
              setVisibility(event.target.value as RelationshipVisibility)
            }
          >
            {visibilityOptions.map((option) => (
              <option key={option.value} value={option.value}>
                {option.label}
              </option>
            ))}
          </Select>
        </FormField>
        <FormField label="Concealment" htmlFor="relationship-concealment">
          <Select
            id="relationship-concealment"
            value={concealedEndpoint ?? ""}
            onChange={(event) =>
              setConcealedEndpoint(
                (event.target.value || null) as RelationshipEndpoint | null,
              )
            }
          >
            {CONCEALMENT_OPTIONS.map((option) => (
              <option key={option.value} value={option.value}>
                {option.label}
              </option>
            ))}
          </Select>
        </FormField>
        {visibility === "TARGETED" ? (
          <FormField label="Recipients" htmlFor="relationship-recipients">
            <div id="relationship-recipients">
              {recipientOptions.map((member) => (
                <Checkbox
                  key={member.userId}
                  label={member.user.displayName}
                  checked={recipientIds.includes(member.userId)}
                  onChange={() => toggleRecipient(member.userId)}
                />
              ))}
              {recipientOptions.length === 0 ? (
                <span>No other members to target.</span>
              ) : null}
            </div>
          </FormField>
        ) : null}
      </details>
      <DestructiveConfirmActions
        canDelete={mode.mode === "edit"}
        confirming={confirmingDelete}
        onConfirmingChange={setConfirmingDelete}
        prompt="Delete this relationship? This can't be undone."
        deleteLabel="Delete"
        onDelete={handleDelete}
        deleting={deleteState.fetching}
        armDisabled={deleteState.fetching}
        onCancel={onClose}
        saveDisabled={
          createState.fetching || updateState.fetching || missingRecipients
        }
      />
    </Form>
  );
}
