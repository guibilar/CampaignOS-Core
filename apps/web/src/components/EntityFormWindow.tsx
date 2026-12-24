import type { FormEvent } from "react";
import { useId, useState } from "react";
import { useMutation, useQuery } from "urql";
import {
  Badge,
  Checkbox,
  Form,
  FormError,
  Select,
  FormField,
  FormActions,
  Icon,
  Input,
  Textarea,
  Button,
} from "@campaignos/ui";

import type { EntityFieldValue } from "@campaignos/plugin-sdk";

import { CampaignDocument, CreateEntityDocument } from "../gql/graphql";
import type { EntityCategory, EntityVisibility } from "../gql/graphql";
import {
  MAX_DESCRIPTION_LENGTH,
  MAX_NAME_LENGTH,
  MAX_TYPE_LENGTH,
} from "../lib/fieldLimits";
import { formatGraphQLError } from "../lib/graphqlError";
import {
  CATEGORY_ICON,
  CATEGORY_OPTIONS,
  MAP_LINKABLE_CATEGORIES,
  VISIBILITY_HINT,
  VISIBILITY_OPTIONS,
} from "../lib/entityLabels";
import {
  findEntityExtension,
  KNOWN_PLUGIN_ENTITY_TYPES,
} from "../lib/pluginUI";
import {
  useWindowChromeSync,
  useWindowUnsavedChanges,
} from "../lib/WindowChromeContext";
import { FieldControl } from "./EntityFieldSchemaForm";
import type { EntitySummary } from "./EntityWindow";
import styles from "./EntityFormWindow.module.css";

export interface EntityFormWindowProps {
  campaignId: string;
  // Handed the entity that was just made. This window does not close itself
  // on success and does not open the new entity — both are the caller's call,
  // because only useQuickCreateWindows has the desktop context to do either.
  onCreated: (entity: EntitySummary) => void;
  onClose: () => void;
  // Seeds the form when opened from a context that already knows part of
  // the answer — e.g. Explorer's "New entity here" from a category/type
  // folder (KAN-159).
  initialCategory?: EntityCategory;
  initialType?: string;
}

// What the map-colour picker shows before it is touched.
const DEFAULT_MAP_COLOR = "#3388ff";

// The "New Entity" quick-create form content — opened as its own window via
// useAddEditWindow instead of nesting a Modal (KAN-108). Create-only: name,
// description, color, etc. are each edited inline from EntityWindow's
// Overview/Settings tabs instead, so this doesn't take a create/edit mode.
//
// Category leads, rather than sitting third: it decides whether three of the
// controls below exist at all, and those three now share one reserved slot
// directly beneath it (.contextPanel) so switching category can't shuffle the
// rest of the form. Everything after that slot is unconditional.
export function EntityFormWindow({
  campaignId,
  onCreated,
  onClose,
  initialCategory,
  initialType,
}: EntityFormWindowProps) {
  // Per-instance ids: two New Entity windows (keyed by category/type) can be
  // open at once, and a fixed datalist id bound the second window's Type
  // field to the first one's suggestions.
  const idPrefix = `create-entity${useId()}`;
  const [createEntityState, createEntity] = useMutation(CreateEntityDocument);
  const [{ data: campaignData }] = useQuery({
    query: CampaignDocument,
    variables: { id: campaignId },
  });
  const members = campaignData?.campaign?.members ?? [];
  // Scenario workspaces have no players, so the PC toggle is hidden there
  // (and the API rejects it regardless).
  const isScenario = campaignData?.campaign?.kind === "SCENARIO";
  const [category, setCategory] = useState<EntityCategory>(
    initialCategory ?? CATEGORY_OPTIONS[0].value,
  );
  const [isPlayerCharacter, setIsPlayerCharacter] = useState(false);
  const [ownerUserId, setOwnerUserId] = useState("");
  // null until the picker is touched; the picker shows DEFAULT_MAP_COLOR
  // meanwhile, so that is also what's saved — showing blue and saving nothing
  // left the pin on its hash-of-type colour.
  const [color, setColor] = useState<string | null>(null);
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [visibility, setVisibility] = useState<EntityVisibility>(
    VISIBILITY_OPTIONS[0].value,
  );
  const [type, setType] = useState(initialType ?? "");
  // `required` only catches an empty field; one holding nothing but spaces
  // passed it and then the trimmed check below returned without a word.
  const [nameError, setNameError] = useState<string | null>(null);
  const [typeError, setTypeError] = useState<string | null>(null);
  const systemId = campaignData?.campaign?.systemId;
  // A plugin can mark a field `createOnly` (EntityFieldSchema) when it
  // classifies what the entity *is* — Lanternfall's Common-NPC-vs-Monster split is
  // the first — and the API refuses to change one later, so this form is the
  // only place it can be answered. Core stays system-agnostic: it renders
  // whatever the matched extension declares and never names a type or field.
  // Scoped to this campaign's system so typing a foreign plugin's type
  // string doesn't prompt for fields the server is going to reject anyway.
  const createOnlyFields = (
    findEntityExtension(type.trim(), systemId)?.fields ?? []
  ).filter((field) => field.createOnly);
  const [createOnlyValues, setCreateOnlyValues] = useState<
    Record<string, EntityFieldValue>
  >({});
  // Suggestions for known plugin entity types (e.g. "Wayfarer") whose
  // registered category matches the one currently selected — same
  // category-relevance filtering relationshipTypeSuggestions.ts applies to
  // Relationship.type — and whose owning plugin matches this campaign's own
  // declared system, since the server rejects any other plugin's type.
  // `type` itself stays freeform (KAN-193's plugins don't require
  // exact-string typing enforced at creation time).
  const typeSuggestions = KNOWN_PLUGIN_ENTITY_TYPES.filter(
    (candidate) =>
      candidate.category === category && candidate.pluginId === systemId,
  ).map((candidate) => candidate.entityType);
  const isMapLinkable = MAP_LINKABLE_CATEGORIES.includes(category);
  // Owner rights over a Player Character exist only for a PLAYER (the
  // server's canActAsCharacterOwner), so a Storyteller or Observer picked
  // here was an owner link that granted nothing. One already picked stays
  // listed, marked, if a live role change takes them out of the PLAYER tier
  // mid-form — a select whose value has no option silently reads Unassigned.
  const ownerCandidates = members.filter(
    (member) => member.role === "PLAYER" || member.userId === ownerUserId,
  );
  const showPlayerCharacter = category === "CHARACTER" && !isScenario;

  // Forms have nothing to "refresh" — only the blocking loading state
  // applies while a save is in flight.
  useWindowChromeSync(createEntityState.fetching);
  // Typed-in text is exactly what WindowChromeHost's close guard exists for:
  // before this, Escape or the X threw a half-written entity away without
  // asking. Only the freeform fields count — nagging about a category the
  // user merely clicked past would train them to ignore the prompt. Cancel
  // still closes unprompted (it routes straight to closeWindow, not through
  // the chrome), which is right for a deliberate, labelled discard.
  useWindowUnsavedChanges(
    name.trim() !== "" ||
      description.trim() !== "" ||
      type.trim() !== (initialType ?? "").trim(),
  );

  function handleCategoryChange(nextCategory: EntityCategory) {
    setCategory(nextCategory);
    if (nextCategory !== "CHARACTER") {
      setIsPlayerCharacter(false);
      setOwnerUserId("");
    }
    if (!MAP_LINKABLE_CATEGORIES.includes(nextCategory)) {
      setColor(null);
    }
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const trimmedName = name.trim();
    const trimmedType = type.trim();
    const trimmedDescription = description.trim();

    // createOnly fields come from the campaign's system, which arrives with
    // the campaign query. Submitting before it lands would send no answer at
    // all — and the field can never be answered from the sheet afterwards —
    // so Create stays disabled until it has.
    setNameError(trimmedName ? null : "Name cannot be empty.");
    setTypeError(trimmedType ? null : "Type cannot be empty.");
    if (!trimmedName || !trimmedType || !campaignData) {
      return;
    }

    // An untouched checkbox is a deliberate `false`, not an absent answer:
    // leaving it null would create an entity the plugin has to treat as
    // unclassified, which is the state reserved for entities that predate
    // the field. Every other type stays null until someone fills it in.
    const extensionValues = Object.fromEntries(
      createOnlyFields.map((field) => [
        field.key,
        createOnlyValues[field.key] ??
          (field.type === "boolean" ? false : null),
      ]),
    );

    const result = await createEntity({
      input: {
        campaignId,
        type: trimmedType,
        extensionValues: createOnlyFields.length ? extensionValues : undefined,
        category,
        name: trimmedName,
        description: trimmedDescription || null,
        visibility,
        isPlayerCharacter: category === "CHARACTER" && isPlayerCharacter,
        ownerUserId:
          category === "CHARACTER" && isPlayerCharacter && ownerUserId
            ? ownerUserId
            : undefined,
        color: isMapLinkable ? (color ?? DEFAULT_MAP_COLOR) : null,
      },
    });
    if (result.data?.createEntity) {
      onCreated(result.data.createEntity);
    }
  }

  return (
    <Form onSubmit={handleSubmit} className={styles.form}>
      <FormError>{formatGraphQLError(createEntityState.error)}</FormError>
      <div className={styles.scroll}>
        <fieldset className={styles.categoryGroup}>
          <legend className={styles.legend}>Category</legend>
          <div className={styles.tiles}>
            {CATEGORY_OPTIONS.map((option) => (
              <label
                key={option.value}
                className={styles.tile}
                data-checked={category === option.value}
              >
                <input
                  className={styles.srOnly}
                  type="radio"
                  name="category"
                  value={option.value}
                  checked={category === option.value}
                  onChange={() => handleCategoryChange(option.value)}
                />
                <Icon
                  icon={CATEGORY_ICON[option.value]}
                  size={16}
                  aria-hidden="true"
                />
                <span className={styles.tileLabel}>{option.label}</span>
              </label>
            ))}
          </div>
        </fieldset>

        <div className={styles.contextPanel}>
          {showPlayerCharacter ? (
            <Checkbox
              className={styles.pill}
              label="Player Character"
              checked={isPlayerCharacter}
              onChange={(event) => {
                const next = event.target.checked;
                setIsPlayerCharacter(next);
                if (!next) {
                  setOwnerUserId("");
                }
              }}
            />
          ) : null}
          {category === "CHARACTER" && isPlayerCharacter ? (
            <FormField label="Owner" htmlFor={`${idPrefix}-owner`}>
              <Select
                id={`${idPrefix}-owner`}
                className={styles.select}
                value={ownerUserId}
                onChange={(event) => setOwnerUserId(event.target.value)}
              >
                <option value="">Unassigned</option>
                {ownerCandidates.map((member) => (
                  <option key={member.userId} value={member.userId}>
                    {member.role === "PLAYER"
                      ? member.user.displayName
                      : `${member.user.displayName} (not a player)`}
                  </option>
                ))}
              </Select>
            </FormField>
          ) : null}
          {isMapLinkable ? (
            <FormField label="Map Color" htmlFor={`${idPrefix}-color`}>
              <Input
                id={`${idPrefix}-color`}
                name="color"
                type="color"
                className={styles.colorInput}
                value={color ?? DEFAULT_MAP_COLOR}
                onChange={(event) => setColor(event.target.value)}
              />
            </FormField>
          ) : null}
          {!showPlayerCharacter && !isMapLinkable ? (
            <p className={styles.contextHint}>
              Nothing extra to set for this category.
            </p>
          ) : null}
        </div>

        <div className={styles.grid}>
          <FormField
            label="Name"
            htmlFor={`${idPrefix}-name`}
            className={styles.full}
            error={nameError ?? undefined}
          >
            <Input
              id={`${idPrefix}-name`}
              name="name"
              maxLength={MAX_NAME_LENGTH}
              value={name}
              invalid={nameError ? true : undefined}
              onChange={(event) => {
                setName(event.target.value);
                setNameError(null);
              }}
              required
            />
          </FormField>

          <FormField
            label="Type"
            htmlFor={`${idPrefix}-type`}
            error={typeError ?? undefined}
          >
            <Input
              id={`${idPrefix}-type`}
              name="type"
              list={`${idPrefix}-type-suggestions`}
              placeholder="e.g. Bandit Chief, Dungeon, Guild"
              maxLength={MAX_TYPE_LENGTH}
              value={type}
              invalid={typeError ? true : undefined}
              onChange={(event) => {
                setType(event.target.value);
                setTypeError(null);
              }}
              required
            />
            <datalist id={`${idPrefix}-type-suggestions`}>
              {typeSuggestions.map((suggestion) => (
                <option key={suggestion} value={suggestion} />
              ))}
            </datalist>
            {typeSuggestions.length ? (
              <div className={styles.suggestions}>
                {typeSuggestions.map((suggestion) => (
                  <Badge
                    key={suggestion}
                    as="button"
                    size="sm"
                    aria-pressed={type.trim() === suggestion}
                    onClick={() => {
                      setType(suggestion);
                      setTypeError(null);
                    }}
                  >
                    {suggestion}
                  </Badge>
                ))}
              </div>
            ) : null}
          </FormField>

          <FormField label="Visibility" htmlFor={`${idPrefix}-visibility`}>
            <Select
              id={`${idPrefix}-visibility`}
              name="visibility"
              className={styles.select}
              value={visibility}
              onChange={(event) =>
                setVisibility(event.target.value as EntityVisibility)
              }
            >
              {VISIBILITY_OPTIONS.map((option) => (
                <option key={option.value} value={option.value}>
                  {option.label}
                </option>
              ))}
            </Select>
            <span className={styles.hint}>{VISIBILITY_HINT[visibility]}</span>
          </FormField>

          {createOnlyFields.map((field) =>
            // A checkbox gets the same pill treatment as Player Character
            // above rather than a label stranded over a bare box.
            field.type === "boolean" ? (
              <Checkbox
                key={field.key}
                className={styles.fullPill}
                label={field.label}
                checked={createOnlyValues[field.key] === true}
                onChange={(event) =>
                  setCreateOnlyValues((current) => ({
                    ...current,
                    [field.key]: event.target.checked,
                  }))
                }
              />
            ) : (
              <FormField
                key={field.key}
                className={styles.full}
                label={field.label}
                htmlFor={`${idPrefix}-field-${field.key}`}
              >
                <FieldControl
                  idPrefix={`${idPrefix}-field`}
                  field={field}
                  value={createOnlyValues[field.key] ?? null}
                  disabled={false}
                  onChange={(value) =>
                    setCreateOnlyValues((current) => ({
                      ...current,
                      [field.key]: value,
                    }))
                  }
                />
              </FormField>
            ),
          )}

          <FormField
            label="Description"
            htmlFor={`${idPrefix}-description`}
            className={styles.full}
          >
            <Textarea
              id={`${idPrefix}-description`}
              name="description"
              rows={3}
              maxLength={MAX_DESCRIPTION_LENGTH}
              value={description}
              onChange={(event) => setDescription(event.target.value)}
            />
          </FormField>
        </div>
      </div>
      <FormActions className={styles.actions}>
        <Button type="button" variant="secondary" onClick={onClose}>
          Cancel
        </Button>
        <Button
          type="submit"
          disabled={createEntityState.fetching || !campaignData}
        >
          Create
        </Button>
      </FormActions>
    </Form>
  );
}
