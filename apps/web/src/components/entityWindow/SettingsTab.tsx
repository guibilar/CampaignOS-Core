import { useEffect, useId, useRef, useState } from "react";
import type { ChangeEvent, FormEvent } from "react";
import { useMutation, useQuery } from "urql";
import { Palette, RotateCcw } from "lucide-react";
import {
  Button,
  Checkbox,
  FormActions,
  FormError,
  FormField,
  Icon,
  Input,
  Modal,
  Select,
} from "@campaignos/ui";

import {
  EntityTypeChangePreviewDocument,
  UpdateEntityDocument,
} from "../../gql/graphql";
import type {
  EntityCategory,
  EntityVisibility,
  UpdateEntityInput,
} from "../../gql/graphql";
import { useCampaignRole } from "../../hooks/useCampaignRole";
import { useIsScenario } from "../../hooks/useIsScenario";
import { useCampaignContext } from "../../lib/CampaignContext";
// Category and visibility were settable only at creation time until this tab
// existed, even though UpdateEntityInput has carried them all along — an
// entity created public could never be walked back to Storyteller-only, and a
// mis-categorised one had to be deleted and retyped. Both option lists (and
// MAP_LINKABLE_CATEGORIES) are shared with EntityFormWindow so the same field
// can't be worded one way while creating and another while editing.
import {
  CATEGORY_OPTIONS,
  MAP_LINKABLE_CATEGORIES,
  VISIBILITY_OPTIONS,
} from "../../lib/entityLabels";
import { formatGraphQLError } from "../../lib/graphqlError";
import {
  findEntityExtension,
  KNOWN_PLUGIN_ENTITY_TYPES,
} from "../../lib/pluginUI";
import type { EntitySummary } from "./types";
import styles from "../EntityWindow.module.css";

// The server reports dropped extensionValues by their schema key. Resolve
// each back to the label the sheet showed it under, so the confirmation
// names fields the way the Storyteller saw them rather than in camelCase.
//
// Deliberately unscoped by systemId, unlike the sheet/card/roll lookups
// elsewhere in this app: PluginRegistry.register rejects a second plugin
// declaring an entityType another already owns, so exactly one plugin can
// answer for a given type and the label is right regardless of which system
// the campaign declares. This is also the only sane behavior for the case
// that motivates it — naming the fields of a type the campaign is moving
// AWAY from.
function fieldLabel(entityType: string, key: string): string {
  const extension = findEntityExtension(entityType);
  return extension?.fields.find((field) => field.key === key)?.label ?? key;
}

// Owner rights over a Player Character exist only for a PLAYER (the server's
// canActAsCharacterOwner, EntityWindow's isPcOwner), so offering a
// Storyteller or an Observer here only created an owner link that grants
// nothing. The currently assigned owner stays listed even if they no longer
// qualify — a select whose value has no option silently shows "Unassigned" —
// marked so the Storyteller can see why and pick someone else.
function playerOwnerOptions(
  members: readonly {
    userId: string;
    role: string;
    user: { displayName: string };
  }[],
  currentOwnerUserId: string,
): { userId: string; label: string }[] {
  const options = members
    .filter((member) => member.role === "PLAYER")
    .map((member) => ({
      userId: member.userId,
      label: member.user.displayName,
    }));
  if (
    currentOwnerUserId &&
    !options.some((option) => option.userId === currentOwnerUserId)
  ) {
    const member = members.find(
      (candidate) => candidate.userId === currentOwnerUserId,
    );
    options.unshift({
      userId: currentOwnerUserId,
      label: member
        ? `${member.user.displayName} (not a player)`
        : "Former member",
    });
  }
  return options;
}

// Only reachable when EntityWindow's hasSettingsTab gate is true (isWriter),
// so every control here can assume the viewer may change it.
export function SettingsTab({
  entity,
  campaignId,
  sheetPublic: sheetPublicFromDetails,
  onSaved,
}: {
  entity: EntitySummary;
  campaignId: string;
  // From the window's details read, not EntitySummary — most construction
  // sites (start menu, graph nodes, map markers) never carry it. Undefined
  // while details are still loading.
  sheetPublic?: boolean;
  // Settings edits are what the Overview tab reads back (its visibility pill,
  // its owner line), so a save here has to invalidate the window's shared
  // record rather than only this tab's local state.
  onSaved: () => void;
}) {
  const [updateEntityState, updateEntity] = useMutation(UpdateEntityDocument);
  // Every control below is marked aria-disabled — never `disabled` — while a
  // save is in flight, and each handler refuses to start a second write
  // instead. Disabling the control the user just changed dropped focus to
  // <body>, outside the window's focus trap, on every save. A ref as well as
  // the mutation state, because the state only flips on the next render and
  // two changes can land before it.
  const savingRef = useRef(false);
  const busy = updateEntityState.fetching;
  async function save(input: Omit<UpdateEntityInput, "id">) {
    savingRef.current = true;
    try {
      return await updateEntity({ input: { id: entity.id, ...input } });
    } finally {
      savingRef.current = false;
    }
  }
  function isSaving() {
    return savingRef.current || busy;
  }
  const [color, setColor] = useState(entity.color ?? null);
  const [hiddenFromGraph, setHiddenFromGraph] = useState(
    entity.hiddenFromGraph,
  );
  const [isPlayerCharacter, setIsPlayerCharacter] = useState(
    entity.isPlayerCharacter ?? false,
  );
  const [ownerUserId, setOwnerUserId] = useState(entity.ownerUserId ?? "");
  const [visibility, setVisibility] = useState<EntityVisibility>(
    entity.visibility,
  );
  const [category, setCategory] = useState<EntityCategory>(entity.category);
  const [typeDraft, setTypeDraft] = useState(entity.type);
  // Same resync-on-prop-change rationale as OverviewTab's image state. The
  // prop only changes identity when one of its values does (EntityWindow
  // memoises it on them), and the two fields a user works on before they
  // are saved — a typed-but-unsubmitted Type, a colour mid-drag — are kept
  // when they differ from what they were synced from, so an unrelated save
  // or someone else's edit doesn't wipe them.
  const [prevEntity, setPrevEntity] = useState(entity);
  if (entity !== prevEntity) {
    setPrevEntity(entity);
    if (color === (prevEntity.color ?? null)) {
      setColor(entity.color ?? null);
    }
    setHiddenFromGraph(entity.hiddenFromGraph);
    setIsPlayerCharacter(entity.isPlayerCharacter ?? false);
    setOwnerUserId(entity.ownerUserId ?? "");
    setVisibility(entity.visibility);
    setCategory(entity.category);
    if (typeDraft === prevEntity.type) {
      setTypeDraft(entity.type);
    }
  }
  // Seeded from the details read once it lands (undefined until then), with
  // the same resync-on-prop-change pattern as the entity snapshot above.
  const [sheetPublic, setSheetPublic] = useState(
    sheetPublicFromDetails ?? false,
  );
  const [prevSheetPublicFromDetails, setPrevSheetPublicFromDetails] = useState(
    sheetPublicFromDetails,
  );
  if (sheetPublicFromDetails !== prevSheetPublicFromDetails) {
    setPrevSheetPublicFromDetails(sheetPublicFromDetails);
    setSheetPublic(sheetPublicFromDetails ?? false);
  }
  // The type the Storyteller has asked to switch to, pending confirmation.
  // Paused until then, so this costs nothing while the field is being typed
  // in — only submitting the row asks the server what the change would cost.
  const [pendingType, setPendingType] = useState<string | null>(null);
  const [
    {
      data: previewData,
      error: previewErrorRaw,
      fetching: previewFetching,
      operation: previewOperation,
    },
  ] = useQuery({
    query: EntityTypeChangePreviewDocument,
    variables: { id: entity.id, type: pendingType ?? "" },
    pause: !pendingType,
    requestPolicy: "network-only",
  });
  // urql keeps the previous answer while a new one is in flight (and while
  // paused), so staging B after cancelling A briefly showed A's dropped
  // fields — with Confirm already enabled. Only an answer to exactly this
  // staged type, and not one being replaced, counts.
  const previewCurrent =
    Boolean(pendingType) &&
    !previewFetching &&
    previewOperation?.variables.type === pendingType;
  const preview = previewCurrent
    ? (previewData?.entityTypeChangePreview ?? null)
    : null;
  const previewError = previewCurrent ? previewErrorRaw : undefined;
  const colorInputRef = useRef<HTMLInputElement>(null);
  // Per-instance ids: two entities' Settings tabs can be open at once, and a
  // fixed datalist id bound the second window's Type field to the first
  // window's suggestions (another category's plugin types).
  const idPrefix = useId();
  const visibilityId = `${idPrefix}-visibility`;
  const categoryId = `${idPrefix}-category`;
  const typeId = `${idPrefix}-type`;
  const typeOptionsId = `${idPrefix}-type-options`;
  const ownerId = `${idPrefix}-owner`;

  const { members } = useCampaignRole(campaignId);
  const ownerOptions = playerOwnerOptions(members, ownerUserId);
  const isScenario = useIsScenario(campaignId);
  const { systemId } = useCampaignContext();

  // Suggestions only — `type` is a free string server-side, so a campaign can
  // use whatever vocabulary it likes. Narrowed to the edited category because
  // a plugin extension declares the category it belongs to, and the server
  // rejects a mismatch — and to this campaign's own declared system, since
  // the server now rejects a plugin type that belongs to a different one.
  const typeSuggestions = KNOWN_PLUGIN_ENTITY_TYPES.filter(
    (candidate) =>
      candidate.category === category && candidate.pluginId === systemId,
  ).map((candidate) => candidate.entityType);

  // Driven by the edited category, not the opener's snapshot, so switching
  // an entity from LOCATION to CHARACTER swaps the controls below with it.
  const isMapLinkable = MAP_LINKABLE_CATEGORIES.includes(category);
  const isCharacter = category === "CHARACTER";

  function openColorPicker() {
    colorInputRef.current?.click();
  }

  // Only the newest color write may settle the swatch — an earlier request
  // answering late would otherwise put back a color the user moved past.
  const colorRequestRef = useRef(0);

  async function commitColor(next: string | null) {
    const request = ++colorRequestRef.current;
    const previous = entity.color ?? null;
    setColor(next);
    const result = await updateEntity({
      input: { id: entity.id, color: next },
    });
    if (request !== colorRequestRef.current) {
      return;
    }
    setColor(
      result.data?.updateEntity
        ? (result.data.updateEntity.color ?? null)
        : previous,
    );
  }

  // React's onChange on a color input fires on every `input` event, i.e. on
  // every step of a drag across the picker — and each one used to be a
  // write broadcast to every viewer. The swatch follows the drag locally;
  // the write waits for the native `change` event, which fires once when the
  // picker is dismissed. Latest-closure ref so the listener, bound once,
  // always commits against the current entity.
  const commitColorRef = useRef(commitColor);
  useEffect(() => {
    commitColorRef.current = commitColor;
  });
  useEffect(() => {
    const input = colorInputRef.current;
    if (!input) {
      return;
    }
    const onNativeChange = () => {
      void commitColorRef.current(input.value);
    };
    input.addEventListener("change", onNativeChange);
    return () => input.removeEventListener("change", onNativeChange);
  });

  async function handleResetColor() {
    await commitColor(null);
  }

  // Every control below shows its new value straight away and settles on the
  // server's answer. On a refusal it has to settle back on the old one: the
  // error banner alone left, say, a rejected CHARACTER→LOCATION switch
  // showing LOCATION — and swapping in the map-color and hide-from-graph
  // controls a CHARACTER can't use.

  async function handleHiddenFromGraphChange(
    event: ChangeEvent<HTMLInputElement>,
  ) {
    if (isSaving()) {
      return;
    }
    const next = event.target.checked;
    const previous = hiddenFromGraph;
    setHiddenFromGraph(next);
    const result = await save({ hiddenFromGraph: next });
    setHiddenFromGraph(
      result.data?.updateEntity
        ? result.data.updateEntity.hiddenFromGraph
        : previous,
    );
  }

  // Unchecking clears the owner too — Entity.changeIsPlayerCharacter already
  // does this server-side (a non-PC can't have an owner), so this just keeps
  // local state from showing a stale owner selection until the next resync.
  async function handlePlayerCharacterChange(
    event: ChangeEvent<HTMLInputElement>,
  ) {
    if (isSaving()) {
      return;
    }
    const next = event.target.checked;
    const previous = { isPlayerCharacter, ownerUserId };
    setIsPlayerCharacter(next);
    if (!next) {
      setOwnerUserId("");
    }
    const result = await save({ isPlayerCharacter: next });
    if (result.data?.updateEntity) {
      setIsPlayerCharacter(result.data.updateEntity.isPlayerCharacter);
      setOwnerUserId(result.data.updateEntity.ownerUserId ?? "");
    } else {
      setIsPlayerCharacter(previous.isPlayerCharacter);
      setOwnerUserId(previous.ownerUserId);
    }
  }

  async function handleOwnerChange(event: ChangeEvent<HTMLSelectElement>) {
    if (isSaving()) {
      return;
    }
    const next = event.target.value;
    const previous = ownerUserId;
    setOwnerUserId(next);
    const result = await save({ ownerUserId: next || null });
    setOwnerUserId(
      result.data?.updateEntity
        ? (result.data.updateEntity.ownerUserId ?? "")
        : previous,
    );
  }

  async function handleSheetPublicChange(event: ChangeEvent<HTMLInputElement>) {
    if (isSaving()) {
      return;
    }
    const next = event.target.checked;
    const previous = sheetPublic;
    setSheetPublic(next);
    const result = await save({ sheetPublic: next });
    if (result.data?.updateEntity) {
      setSheetPublic(result.data.updateEntity.sheetPublic);
      onSaved();
    } else {
      setSheetPublic(previous);
    }
  }

  async function handleVisibilityChange(event: ChangeEvent<HTMLSelectElement>) {
    if (isSaving()) {
      return;
    }
    const next = event.target.value as EntityVisibility;
    const previous = visibility;
    setVisibility(next);
    const result = await save({ visibility: next });
    if (result.data?.updateEntity) {
      setVisibility(result.data.updateEntity.visibility);
      onSaved();
    } else {
      setVisibility(previous);
    }
  }

  // Only a CHARACTER can be a Player Character, and the server does not clear
  // the flag on its own: a bare category change on a PC is refused. So moving
  // a PC out of CHARACTER sends isPlayerCharacter: false in the same call —
  // EntityService.updateEntity applies the false first when both change, and
  // unflagging clears the owner too. The response, not the local guess, is
  // what these three fields settle on.
  async function handleCategoryChange(event: ChangeEvent<HTMLSelectElement>) {
    if (isSaving()) {
      return;
    }
    const next = event.target.value as EntityCategory;
    const previous = category;
    setCategory(next);
    const result = await save({
      category: next,
      ...(isPlayerCharacter && next !== "CHARACTER"
        ? { isPlayerCharacter: false }
        : {}),
    });
    if (result.data?.updateEntity) {
      setCategory(result.data.updateEntity.category);
      setIsPlayerCharacter(result.data.updateEntity.isPlayerCharacter);
      setOwnerUserId(result.data.updateEntity.ownerUserId ?? "");
      onSaved();
    } else {
      setCategory(previous);
    }
  }

  // Unlike every other control here, the type is not applied on change.
  // It backs the entity's character sheet, and switching it discards any
  // field value the new type's schema has no home for — so the change is
  // staged, priced by the server, and confirmed.
  function handleTypeSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (isSaving()) {
      return;
    }
    const next = typeDraft.trim();

    if (!next || next === entity.type) {
      return;
    }

    setPendingType(next);
  }

  async function confirmTypeChange() {
    if (!pendingType) {
      return;
    }

    const result = await updateEntity({
      input: { id: entity.id, type: pendingType },
    });

    if (result.data?.updateEntity) {
      setTypeDraft(result.data.updateEntity.type);
      setPendingType(null);
      onSaved();
    }
  }

  const actionError = formatGraphQLError(updateEntityState.error);

  return (
    <div className={styles.settings}>
      <FormField label="Visibility" htmlFor={visibilityId}>
        <Select
          id={visibilityId}
          value={visibility}
          aria-disabled={busy || undefined}
          onChange={handleVisibilityChange}
        >
          {VISIBILITY_OPTIONS.map((option) => (
            <option key={option.value} value={option.value}>
              {option.label}
            </option>
          ))}
        </Select>
      </FormField>
      <FormField label="Category" htmlFor={categoryId}>
        <Select
          id={categoryId}
          value={category}
          aria-disabled={busy || undefined}
          onChange={handleCategoryChange}
        >
          {CATEGORY_OPTIONS.map((option) => (
            <option key={option.value} value={option.value}>
              {option.label}
            </option>
          ))}
        </Select>
      </FormField>
      <form className={styles.typeRow} onSubmit={handleTypeSubmit}>
        <FormField label="Type" htmlFor={typeId}>
          <Input
            id={typeId}
            list={typeOptionsId}
            value={typeDraft}
            aria-disabled={busy || undefined}
            readOnly={busy}
            onChange={(event) => setTypeDraft(event.target.value)}
          />
          <datalist id={typeOptionsId}>
            {typeSuggestions.map((option) => (
              <option key={option} value={option} />
            ))}
          </datalist>
        </FormField>
        <Button
          type="submit"
          variant="secondary"
          disabled={
            updateEntityState.fetching ||
            !typeDraft.trim() ||
            typeDraft.trim() === entity.type
          }
        >
          Change type
        </Button>
      </form>
      {pendingType ? (
        <Modal open onClose={() => setPendingType(null)}>
          <h2>Change type</h2>
          <p>
            Change <strong>{entity.name}</strong> from{" "}
            <strong>{entity.type}</strong> to <strong>{pendingType}</strong>?
          </p>
          {previewError ? (
            <FormError>{formatGraphQLError(previewError)}</FormError>
          ) : !preview ? (
            <p>Checking what this affects…</p>
          ) : preview.droppedKeys.length > 0 ? (
            <>
              <p>
                {preview.droppedKeys.length}{" "}
                {preview.droppedKeys.length === 1 ? "field has" : "fields have"}{" "}
                no equivalent on {pendingType} and will be cleared:
              </p>
              <ul>
                {preview.droppedKeys.map((key) => (
                  <li key={key}>{fieldLabel(entity.type, key)}</li>
                ))}
              </ul>
              <p>{preview.keptKeys.length} kept.</p>
            </>
          ) : (
            <p>No sheet data is lost.</p>
          )}
          {actionError ? <FormError>{actionError}</FormError> : null}
          <FormActions>
            <Button
              type="button"
              variant="secondary"
              onClick={() => setPendingType(null)}
            >
              Cancel
            </Button>
            <Button
              type="button"
              variant="destructive"
              disabled={updateEntityState.fetching || !preview}
              onClick={confirmTypeChange}
            >
              Change type
            </Button>
          </FormActions>
        </Modal>
      ) : null}
      {isMapLinkable ? (
        <div className={styles.colorRow}>
          <input
            ref={colorInputRef}
            type="color"
            // A color input can't be empty — this is only the picker's
            // starting hue when no override is set yet, not a preview of
            // the type-derived colour the map actually falls back to.
            value={color ?? "#3388ff"}
            className={styles.hiddenFileInput}
            onChange={(event) => setColor(event.target.value)}
          />
          <Button
            type="button"
            variant="secondary"
            disabled={updateEntityState.fetching}
            onClick={openColorPicker}
          >
            <Icon icon={Palette} size={15} aria-hidden="true" />
            {color ? "Change Map Color" : "Set Map Color"}
          </Button>
          {color ? (
            <>
              <span
                className={styles.colorSwatch}
                style={{ backgroundColor: color }}
                aria-hidden="true"
              />
              <Button
                type="button"
                variant="secondary"
                disabled={updateEntityState.fetching}
                onClick={handleResetColor}
              >
                <Icon icon={RotateCcw} size={15} aria-hidden="true" />
                Reset
              </Button>
            </>
          ) : null}
        </div>
      ) : null}
      {findEntityExtension(entity.type, systemId) ? (
        isCharacter ? (
          // The CHARACTER rule is fixed server-side (canViewEntitySheet) —
          // shown as a statement, not a control, so a Storyteller knows why
          // there's no toggle here.
          <p className={styles.sheetVisibilityNote}>
            Sheet stats are visible only to storytellers and, for a Player
            Character, its owning player.
          </p>
        ) : (
          <Checkbox
            label="Sheet stats visible to players"
            checked={sheetPublic}
            aria-disabled={busy || undefined}
            onChange={handleSheetPublicChange}
          />
        )
      ) : null}
      {isCharacter ? (
        // Scenario workspaces have no players, so the PC toggle (and owner
        // picker) has nothing to offer there — and the API rejects flipping
        // it on regardless.
        !isScenario ? (
          <>
            <Checkbox
              label="Player Character"
              checked={isPlayerCharacter}
              aria-disabled={busy || undefined}
              onChange={handlePlayerCharacterChange}
            />
            {isPlayerCharacter ? (
              <FormField label="Owner" htmlFor={ownerId}>
                <Select
                  id={ownerId}
                  value={ownerUserId}
                  aria-disabled={busy || undefined}
                  onChange={handleOwnerChange}
                >
                  <option value="">Unassigned</option>
                  {ownerOptions.map((option) => (
                    <option key={option.userId} value={option.userId}>
                      {option.label}
                    </option>
                  ))}
                </Select>
              </FormField>
            ) : null}
          </>
        ) : null
      ) : (
        // A CHARACTER always appears in the relationship graph
        // (Entity.validateHiddenFromGraph rejects hiding one), so this
        // control has nothing to do there.
        <Checkbox
          label="Hide from relationship graph"
          checked={hiddenFromGraph}
          aria-disabled={busy || undefined}
          onChange={handleHiddenFromGraphChange}
        />
      )}
      {actionError ? <FormError>{actionError}</FormError> : null}
    </div>
  );
}
