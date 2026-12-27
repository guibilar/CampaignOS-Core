import {
  Suspense,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { useMutation, useQuery } from "urql";
import {
  ArrowDown,
  ArrowUp,
  Check,
  GripVertical,
  Pencil,
  Plus,
  Play,
  Save,
  Swords,
  X,
} from "lucide-react";
import {
  Badge,
  Button,
  Checkbox,
  EmptyState,
  ErrorBoundary,
  FormError,
  Icon,
  IconButton,
  Input,
  Select,
  VisuallyHidden,
} from "@campaignos/ui";
import { findCombatPlugin, KNOWN_PLUGINS } from "@campaignos/plugin-runtime";
import type {
  CombatantSummary,
  PendingReactionView,
  RollDiceInput,
  RollDiceResult,
  VitalsVisibility,
} from "@campaignos/plugin-sdk/ui";
import type { EntityFieldValue } from "@campaignos/plugin-sdk";
import type { CampaignDataResource } from "../gql/graphql";

import {
  AdvanceCampaignTimerRoundDocument,
  CampaignDocument,
  CombatantsDocument,
  MeDocument,
  MutatePluginStateDocument,
  ResetCampaignTimerDocument,
  StartCampaignTimerDocument,
  UpdateEntityDocument,
} from "../gql/graphql";
import { useCampaignContext } from "../lib/CampaignContext";
import { useLiveRefresh } from "../lib/LiveUpdatesContext";
import { formatGraphQLError } from "../lib/graphqlError";
import { useCampaignTimers } from "../hooks/useCampaignTimers";
import { useCombatStateJson } from "../hooks/useCombatStateJson";
import { useDiceRoller } from "../hooks/useDiceRoller";
import { RollSessionPicker } from "./RollSessionPicker";
import { useListReorder } from "../hooks/useListReorder";
import { findRoundTimer } from "../lib/campaignTimers";
import {
  COMBAT_SCENE_COMPONENTS,
  COMBATANT_CARD_COMPONENTS,
  findEntityExtension,
  qualifyRollKind,
} from "../lib/pluginUI";
import { useWindowChromeSync } from "../lib/WindowChromeContext";
import styles from "./CombatWindow.module.css";

// `state` is opaque JSON, matching the generic mutatePluginState/pluginState
// contract (see apps/api's modules/pluginState). This shape is declared
// locally on purpose — importing the owning plugin's type would be exactly
// the coupling this window is meant not to have. Only structural agreement is
// needed, same spirit as plugin-sdk's own CombatParticipantView.
interface CombatParticipantState {
  combatantId: string;
  entityId: string;
  entityType: string;
  label: string;
  tracking: "SHEET" | "INSTANCE";
  overrides: Record<string, EntityFieldValue>;
  vitalsVisibility: VitalsVisibility;
  vitalsBand: string | null;
  // Opaque: written by whichever system owns the encounter, read only by its
  // own combatant card. See plugin-sdk's CombatParticipantView.
  state: Record<string, unknown>;
}

interface CombatEncounterState {
  id: string;
  campaignId: string;
  round: number;
  currentIndex: number;
  participants: CombatParticipantState[];
  pendingReaction: PendingReactionView | null;
  spawnCounts: Record<string, number>;
  // How a masked combatant's vitals show to players. The owning plugin's
  // vocabulary, offered here only as the two choices MASK_STYLE_OPTIONS
  // names.
  maskStyle?: string;
  updatedAt: string;
}

// A campaign entity as the picker/roster sees it, before it's ever joined a
// fight — CombatantsDocument's raw shape, kept local for the same reason
// CombatParticipantState is: no plugin type crosses into this file.
interface CombatEntity {
  id: string;
  name: string;
  type: string;
  // Who may see the entity at all — decides whether a combatant's rolls can
  // name it in the campaign's shared dice log (see isRollConcealed).
  visibility?: string | null;
  // The member who owns this character (a PC), if any — the player who may
  // act for it themselves (see viewerOwnsCombatant/ownerPlayerName below).
  ownerUserId?: string | null;
  extensionValues: Record<string, EntityFieldValue>;
  // Server-computed sheet gate (canViewEntitySheet): false means this
  // viewer received extensionValues redacted to {} — a plugin card would
  // render an all-zero stat block, so the roster falls back to the
  // name-only row for them.
  canViewSheet: boolean;
}

// One "join the fight" line the picker builds and `start`/`addParticipants`
// both take — mirrors the plugin-side CombatSpawnInput shape structurally
// (never imported; args cross the mutatePluginState boundary as opaque
// JSON, same as every other method call in this file).
interface SpawnLine {
  entityId: string;
  entityType: string;
  name: string;
  // The Storyteller's own name for the spawn, when they typed one.
  label?: string;
  count: number;
  vitalsVisibility: VitalsVisibility;
  initialOverrides?: Record<string, EntityFieldValue>;
}

// Module scope so the array identity is stable. useLiveRefresh takes it as an
// effect dependency, and this window re-renders on every subscription event
// during a fight — an inline literal would re-run that effect each time. Other
// call sites pass a literal because they re-render rarely enough not to care.
const ENTITY_RESOURCES: CampaignDataResource[] = ["ENTITY"];

const VITALS_VISIBILITY_OPTIONS: { value: VitalsVisibility; label: string }[] =
  [
    { value: "VISIBLE", label: "Visible" },
    { value: "MASKED", label: "Masked (vitals hidden)" },
    { value: "HIDDEN", label: "Hidden (off the roster)" },
  ];

// What a player sees of a masked combatant's vitals.
const MASK_STYLE_OPTIONS: { value: string; label: string }[] = [
  { value: "BAND", label: "Masked vitals: severity only" },
  { value: "UNKNOWN", label: "Masked vitals: nothing" },
];

// COMBATANT_CARD_COMPONENTS is a plain Record, whose value type has no
// `| undefined` — an accurate lookup MISS still needs one, so this widens
// the read rather than the map itself (registrations elsewhere key off the
// narrower type on purpose).
function cardComponent(
  entityType: string,
  systemId: string | null | undefined,
): (typeof COMBATANT_CARD_COMPONENTS)[string] | undefined {
  // Gated by systemId so a leftover or system-switched mismatched entity
  // (see the plugin-leak fix) falls back to the plain roster row below
  // rather than a foreign plugin's combatant card.
  return findEntityExtension(entityType, systemId)
    ? COMBATANT_CARD_COMPONENTS[entityType]
    : undefined;
}

// The payload rides along untouched: it is the plugin's, and it is where a
// plugin keeps whatever tells two reactions between the same pair apart.
function reactionKey(reaction: PendingReactionView | null) {
  return reaction
    ? {
        initiatorCombatantId: reaction.initiatorCombatantId,
        targetCombatantId: reaction.targetCombatantId,
        payload: reaction.payload,
      }
    : null;
}

// Whose turn it is, as the encounter's (round, combatant) pair — the key the
// server's advanceTurn compare-and-swap takes.
function activeTurn(
  encounter: CombatEncounterState,
): { round: number; combatantId: string } | null {
  const active = encounter.participants[encounter.currentIndex];
  return active
    ? { round: encounter.round, combatantId: active.combatantId }
    : null;
}

// Whether `after` is the turn straight after `viewed` — i.e. our own
// advanceTurn landed. A declined compare-and-swap hands back the encounter as
// whoever moved it left it, which has ALSO moved off `viewed`, so "the turn
// changed" can't tell the two apart; "it moved exactly one step" can.
function advancedOneStepFrom(
  viewed: { round: number; combatantId: string },
  after: CombatEncounterState,
): boolean {
  const index = after.participants.findIndex(
    (p) => p.combatantId === viewed.combatantId,
  );
  if (index === -1) return false;
  const next = (index + 1) % after.participants.length;
  const now = activeTurn(after);
  return (
    now !== null &&
    now.combatantId === after.participants[next].combatantId &&
    now.round === viewed.round + (next === 0 ? 1 : 0)
  );
}

function turnMoved(
  before: CombatEncounterState,
  after: CombatEncounterState,
): boolean {
  const a = activeTurn(before);
  const b = activeTurn(after);
  return a?.round !== b?.round || a?.combatantId !== b?.combatantId;
}

// Whether a combatant's rolls must be filed without naming it: the dice log
// is campaign-wide, and filtered only by the roll's own entity, so a roll
// tagged with a HIDDEN combatant's (visible) entity — or with the entity
// behind a MASKED row the players see only as a label — announces exactly
// what the Storyteller chose not to show.
function isRollConcealed(
  participant: CombatParticipantState,
  entity: CombatEntity | undefined,
): boolean {
  if (participant.vitalsVisibility === "HIDDEN") return true;
  return (
    participant.vitalsVisibility === "MASKED" &&
    (entity?.visibility ?? "PUBLIC") !== "PUBLIC"
  );
}

// Whether the players get this combatant's row at all — the rule the
// plugin's own redaction applies before a player's copy of the fight is sent
// (HIDDEN drops the row; so does an entity they can't see, unless MASKED
// keeps it as a label). A writer's card reads it to know whether a player
// could even see an attack waiting on them.
function isHiddenFromPlayers(
  participant: CombatParticipantState,
  entity: CombatEntity | undefined,
): boolean {
  if (participant.vitalsVisibility === "HIDDEN") return true;
  return (
    participant.vitalsVisibility !== "MASKED" &&
    (entity?.visibility ?? "PUBLIC") !== "PUBLIC"
  );
}

// Only the keys a card's write actually changed, against the values it was
// handed. Cards post the whole sheet (they can't know which keys a host
// tracks), and replacing the whole sheet put back whatever the roster read
// last — undoing a player's own edit made in between.
function changedKeys(
  values: Record<string, EntityFieldValue>,
  before: Record<string, EntityFieldValue>,
): Record<string, EntityFieldValue> {
  return Object.fromEntries(
    Object.entries(values).filter(([key, value]) => before[key] !== value),
  );
}

// One row when no plugin registered a COMBATANT_CARD for this entityType —
// same "falls back to something legible" precedent as DiceRollsWindow's
// RollLabel for DICE_LOG_ENTRY. Name and type only: a combatant's vitals are
// system-specific (which field is "health"? is there one?), and the roster
// includes plain core entities that have no plugin fields at all. A system
// that wants to draw its own stats here registers a card. Also the fallback
// for a combatant whose source entity this viewer cannot even fetch (a
// MASKED combatant naming a STORYTELLER-only entity) — label/entityType come
// from the participant itself in that case, never from the entity.
function PlainCombatantRow({
  entityName,
  entityType,
  vitalsBand,
  missing = false,
}: CombatantSummary & { missing?: boolean }) {
  return (
    <div className={styles.plainRow}>
      <span>{entityName}</span>
      {entityType ? (
        <span className={styles.plainRowType}>{entityType}</span>
      ) : null}
      {missing ? (
        <Badge variant="warning">No longer in the campaign</Badge>
      ) : null}
      {vitalsBand ? (
        <span className={styles.plainRowType}>
          {vitalsBand === "unknown" ? "Vitals ???" : `Vitals: ${vitalsBand}`}
        </span>
      ) : null}
    </div>
  );
}

// The picker used both to start a fight and to add reinforcements to a live
// one — a row per available entity, a count stepper (instancing a horde),
// and a visibility select (masking a monster). Local to this file: nothing
// here is reused elsewhere.
function CombatantPicker({
  entities,
  selectedIds,
  toggleSelected,
  countFor,
  setCount,
  visibilityFor,
  setVisibility,
  labelFor,
  setLabel,
}: {
  entities: CombatEntity[];
  selectedIds: Set<string>;
  toggleSelected: (entityId: string) => void;
  countFor: (entityId: string) => number;
  setCount: (entityId: string, count: number) => void;
  visibilityFor: (entityId: string) => VitalsVisibility;
  setVisibility: (entityId: string, visibility: VitalsVisibility) => void;
  labelFor: (entityId: string) => string;
  setLabel: (entityId: string, label: string) => void;
}) {
  return (
    <ul className={styles.picker}>
      {entities.map((entity) => (
        <li key={entity.id}>
          <Checkbox
            variant="row"
            className={styles.pickerRow}
            checked={selectedIds.has(entity.id)}
            onChange={() => toggleSelected(entity.id)}
            label={
              <>
                {entity.name}
                <span className={styles.pickerType}>{entity.type}</span>
              </>
            }
          />
          {selectedIds.has(entity.id) ? (
            <div className={styles.pickerOptions}>
              <label className={styles.pickerOptionLabel}>
                Count
                <Input
                  type="number"
                  className={styles.pickerCountInput}
                  min={1}
                  max={20}
                  value={countFor(entity.id)}
                  onChange={(event) =>
                    // Not floored to 1 here — that would force the field's
                    // controlled value back to "1" on every keystroke a
                    // clear-then-type produces, corrupting the next digit
                    // typed into it (e.g. clear, type "3" -> "13"). countFor
                    // floors at read time instead.
                    setCount(entity.id, Number(event.target.value) || 0)
                  }
                />
              </label>
              <label className={styles.pickerOptionLabel}>
                Vitals
                <Select
                  value={visibilityFor(entity.id)}
                  onChange={(event) =>
                    setVisibility(
                      entity.id,
                      event.target.value as VitalsVisibility,
                    )
                  }
                >
                  {VITALS_VISIBILITY_OPTIONS.map((option) => (
                    <option key={option.value} value={option.value}>
                      {option.label}
                    </option>
                  ))}
                </Select>
              </label>
              {/* What the table calls it. A masked combatant over an entity
                  players can't see shows them this name or, left blank, a
                  neutral one — never the entity's own. */}
              <label className={styles.pickerOptionLabel}>
                Name
                <Input
                  placeholder={entity.name}
                  maxLength={60}
                  value={labelFor(entity.id)}
                  onChange={(event) => setLabel(entity.id, event.target.value)}
                />
              </label>
            </div>
          ) : null}
        </li>
      ))}
    </ul>
  );
}

export function CombatWindow() {
  const { campaignId, isWriter, role } = useCampaignContext();
  // Who is looking, to tell a player which combatant is their own.
  const [{ data: meData }] = useQuery({ query: MeDocument });
  const viewerId = meData?.me?.id ?? null;

  // Kept for combatMode/systemId below — the role itself now comes from
  // CampaignContext.
  const [{ data: campaignData }] = useQuery({
    query: CampaignDocument,
    variables: { id: campaignId },
  });
  const [
    { data: combatantsData, fetching: combatantsFetching },
    reexecuteCombatants,
  ] = useQuery({
    query: CombatantsDocument,
    variables: { campaignId },
  });

  // Whichever registered RPG system provides combat for THIS campaign, or
  // null if none does. Resolved per campaign (not at module scope) because
  // a declared systemId restricts which plugin's combat engine applies;
  // until the campaign loads there is nothing to run combat against anyway.
  const COMBAT = useMemo(() => {
    const campaign = campaignData?.campaign;
    return campaign ? findCombatPlugin(KNOWN_PLUGINS, campaign.systemId) : null;
  }, [campaignData?.campaign]);

  const combatMode = campaignData?.campaign?.combatMode ?? "AUTOMATED";
  // The campaign's declared system, as cardComponent/qualifyRollKind want it:
  // undefined while the campaign is still loading means "don't scope yet",
  // which is the same default findEntityExtension already applies.
  const systemId = campaignData?.campaign?.systemId;

  // Every CHARACTER entity available to join a fight — NOT the roster of an
  // active encounter (that's `roster` below, built from the encounter's own
  // participants, one entry per SPAWNED INSTANCE rather than one per
  // entity).
  const entities: CombatEntity[] = useMemo(
    () => combatantsData?.entities ?? [],
    [combatantsData],
  );
  const entitiesById = useMemo(
    () => new Map(entities.map((e) => [e.id, e])),
    [entities],
  );

  // The query, the subscription and the two-nulls precedence between them all
  // live in the hook now — the round clock's auto-advance listener needs the
  // same state from outside this window, and that precedence is the one part
  // of it that must not exist twice.
  const {
    stateJson,
    fetching: stateFetching,
    error: stateError,
    refetch: reexecutePluginState,
  } = useCombatStateJson(campaignId, campaignData?.campaign?.systemId);

  const encounter: CombatEncounterState | null = useMemo(() => {
    if (!stateJson) {
      return null;
    }
    try {
      return JSON.parse(stateJson) as CombatEncounterState;
    } catch {
      // Plugin state arrives over a live subscription, so a malformed payload
      // is a render-time throw for whoever happens to be watching. Same
      // tolerance MapsWindow applies to a bad territory row: log it and show
      // "no encounter" rather than take the window down.
      console.error(
        "Combat plugin state isn't valid JSON; treating the encounter as empty.",
      );
      return null;
    }
  }, [stateJson]);

  // The per-participant roster the cards and roster list actually render —
  // one CombatantSummary per SPAWNED INSTANCE (participant.combatantId),
  // with the entity's sheet merged under the participant's own overrides
  // patch. A participant whose source entity this viewer cannot fetch (a
  // MASKED-but-not-HIDDEN combatant naming a STORYTELLER-only entity) still
  // gets a row — entityType/label live on the participant itself for
  // exactly this case (see plugin-sdk's CombatParticipantView).
  const roster: CombatantSummary[] = useMemo(() => {
    if (!encounter) return [];
    return encounter.participants.map((participant) => {
      const entity = entitiesById.get(participant.entityId);
      return {
        combatantId: participant.combatantId,
        entityId: participant.entityId,
        entityType: participant.entityType || entity?.type || "",
        // Never the raw entityId: a MASKED row over an entity this viewer
        // can't see carries an opaque id in its place, and that is not a name.
        entityName: participant.label || entity?.name || "Unknown combatant",
        extensionValues: entity
          ? { ...entity.extensionValues, ...participant.overrides }
          : participant.overrides,
        vitalsVisibility: participant.vitalsVisibility,
        vitalsBand: participant.vitalsBand,
        rollsConcealed: isRollConcealed(participant, entity),
        hiddenFromPlayers: isHiddenFromPlayers(participant, entity),
        // Opaque to the host; the combat plugin's cards read each other's.
        state: participant.state,
      };
    });
  }, [encounter, entitiesById]);
  const rosterById = useMemo(
    () => new Map(roster.map((c) => [c.combatantId, c])),
    [roster],
  );

  // Players who may act for their own character (the combat plugin decides
  // what that means — answering an attack, for Lanternfall). Keyed by user id to the
  // name a writer's card shows while it waits on them. Only PLAYER: an
  // Observer acts for no one, and a writer acts for everyone anyway.
  const actingPlayerNames = useMemo(
    () =>
      new Map(
        (campaignData?.campaign?.members ?? [])
          .filter((member) => member.role === "PLAYER")
          .map((member) => [member.userId, member.user.displayName]),
      ),
    [campaignData?.campaign?.members],
  );

  // Combatants whose entity has been deleted since they joined. A writer's
  // Combatants query returns every live CHARACTER entity, so a participant
  // missing from it is gone — not hidden. They stay on the roster (removing
  // them is the Storyteller's call) but are flagged, and no card can pick them as
  // a target, where every write against them would fail. A player's query
  // legitimately lacks entities, so this is a writer-only judgement.
  const missingCombatantIds = useMemo(() => {
    if (!isWriter || !combatantsData || !encounter) return new Set<string>();
    return new Set(
      encounter.participants
        .filter((p) => !entitiesById.has(p.entityId))
        .map((p) => p.combatantId),
    );
  }, [isWriter, combatantsData, encounter, entitiesById]);
  const targetableRoster = useMemo(
    () =>
      missingCombatantIds.size === 0
        ? roster
        : roster.filter((c) => !missingCombatantIds.has(c.combatantId)),
    [roster, missingCombatantIds],
  );

  // Every other data window hands the chrome a real refetch; this one used to
  // pass `() => {}`, which cost two things. The title-bar refresh button did
  // nothing — and on a phone that button is the only way to refetch at all,
  // since the mobile shell disables pull-to-refresh on purpose (see
  // MobileAppScreen). And being a fresh arrow every render, it re-registered
  // through useWindowChromeSync's `[onRefresh]` effect on *every* render of
  // this window — which during a fight is every subscription event, every
  // card action and every pick in the roster.
  const refresh = useCallback(() => {
    reexecuteCombatants({ requestPolicy: "network-only" });
    reexecutePluginState();
  }, [reexecuteCombatants, reexecutePluginState]);

  // The chrome's loading overlay blocks and blurs the whole window, so it is
  // only for a window with nothing to show yet. Every hit re-reads the roster
  // (see refreshRoster below), and an overlay for that hid the fight at the
  // very moment something happened in it. Acting on the old numbers meanwhile
  // is safe: onUpdateCombatant computes from the freshest sheet, not from what
  // the card shows.
  useWindowChromeSync(
    (combatantsFetching && !combatantsData) || (stateFetching && !encounter),
    refresh,
  );

  // HP is not in the combat blob. It lives on each entity's extensionValues
  // and is written with the ordinary
  // updateEntity mutation, so the roster has to hear about entity writes.
  //
  // This used to key off `lastEvent` — the plugin-state subscription — on the
  // reasoning that "this schema has no entity subscription". That was true when
  // it was written and is not any more: `campaignDataChanged` carries an ENTITY
  // resource, published by changeBroadcast.ts for every mutation that touches
  // one. Keying off combat events meant an HP change made anywhere *other* than
  // through a combat action — the Storyteller editing the target's sheet in its own
  // window, a player spending their own hit points — reached this roster only
  // when somebody next advanced the turn.
  //
  // Narrowed to the roster deliberately: the encounter blob rides its own
  // subscription and needs no re-read.
  const refreshRoster = useCallback(() => {
    reexecuteCombatants({ requestPolicy: "network-only" });
  }, [reexecuteCombatants]);

  useLiveRefresh(ENTITY_RESOURCES, refreshRoster);

  const scrollAreaRef = useRef<HTMLDivElement | null>(null);
  // combatantId, not entityId: the drag handle reorders PARTICIPANTS, and an
  // entityId can now name more than one of them (a horde of identical
  // zombies) — data-reorder-id below is keyed the same way.
  const participantIds = useMemo(
    () => encounter?.participants.map((p) => p.combatantId) ?? [],
    [encounter],
  );

  const [, mutatePluginState] = useMutation(MutatePluginStateDocument);
  const [, updateEntity] = useMutation(UpdateEntityDocument);
  const {
    roll,
    liveSessions: liveRollSessions,
    needsSessionChoice,
    chosenSessionId: chosenRollSessionId,
    chooseSession: chooseRollSession,
  } = useDiceRoller(campaignId, { isWriter });
  const [error, setError] = useState<string | null>(null);

  // The campaign's optional round clock (core state, not this plugin's), so
  // "Next Turn" restarts the shot clock instead of the Storyteller driving two
  // controls in lockstep. Null when the table hasn't made one — everything
  // below no-ops in that case, and combat works exactly as it did before.
  const { timers } = useCampaignTimers(campaignId);
  const roundTimer = findRoundTimer(timers);
  const [, advanceTimerRound] = useMutation(AdvanceCampaignTimerRoundDocument);
  const [, startTimer] = useMutation(StartCampaignTimerDocument);
  const [, resetTimer] = useMutation(ResetCampaignTimerDocument);

  // Returns the encounter the mutation produced, so a caller can act on the
  // NEW state rather than the subscription's not-yet-arrived one.
  async function callMethod(
    method: string,
    args: Record<string, unknown>,
  ): Promise<CombatEncounterState | null> {
    return (await runMethod(method, args)).state;
  }

  // For the card callbacks: the card's own try/catch is what reports a
  // failure, so a refused write has to reach it as a rejection. They used to
  // resolve regardless, and the card printed the outcome of an action the
  // server had refused.
  async function requireMethod(
    method: string,
    args: Record<string, unknown>,
  ): Promise<CombatEncounterState | null> {
    const result = await runMethod(method, args);
    if (!result.ok) {
      throw new Error(result.error ?? "Something went wrong.");
    }
    return result.state;
  }

  // callMethod's null means both "failed" and "the slot is now empty" — the
  // latter being exactly what a successful `end` returns. Callers that act on
  // success (End Combat resetting the round clock) need the two apart.
  async function runMethod(
    method: string,
    args: Record<string, unknown>,
  ): Promise<{
    ok: boolean;
    state: CombatEncounterState | null;
    error?: string;
  }> {
    setError(null);
    const result = await mutatePluginState({
      campaignId,
      pluginId: COMBAT?.pluginId ?? "",
      key: COMBAT?.combat.stateKey ?? "",
      method,
      argsJson: JSON.stringify(args),
    });
    if (result.error) {
      const message =
        formatGraphQLError(result.error) ?? "Something went wrong.";
      setError(message);
      return { ok: false, state: null, error: message };
    }

    const json = result.data?.mutatePluginState.state;
    if (!json) {
      return { ok: true, state: null };
    }

    try {
      return { ok: true, state: JSON.parse(json) as CombatEncounterState };
    } catch {
      // Same tolerance as the render path above: a malformed payload means
      // "no encounter to act on", not a throw inside a click handler.
      return { ok: true, state: null };
    }
  }

  // Start, Next Turn and End each send a turn-economy mutation the server
  // applies however many times it arrives: a double-clicked Next Turn skipped
  // a combatant, and a double-clicked Start saved two encounters, the second
  // overwriting the first while the first went on to reorder ids that no
  // longer existed. The ref blocks the second click before React has even
  // re-rendered the disabled button; the state is what disables it.
  const turnActionInFlightRef = useRef(false);
  const [turnActionBusy, setTurnActionBusy] = useState(false);

  async function runTurnAction(action: () => Promise<void>) {
    if (turnActionInFlightRef.current) return;
    turnActionInFlightRef.current = true;
    setTurnActionBusy(true);
    try {
      await action();
    } finally {
      turnActionInFlightRef.current = false;
      setTurnActionBusy(false);
    }
  }

  // Routes a card's "write this combatant's vitals" intent to whichever
  // subsystem actually owns them: a SHEET-tracked combatant's vitals ARE the
  // entity, so this goes through updateEntity exactly as it always has; an
  // INSTANCE-tracked one keeps them in the encounter instead, through
  // setOverrides. Either way the card sends the same full merged
  // extensionValues object it always has (sheet spread plus a delta) — the
  // INSTANCE side doesn't need to know which keys are "vitals" to filter to,
  // since the plugin's own setOverrides does that filtering (apps/web must
  // not know a system-specific field name like vigorCurrent, any more than
  // this file already avoids one).
  //
  // Writes to one combatant are serialized, and onUpdateCombatant (the
  // read-modify-write form, see plugin-sdk) hands the card the freshest
  // values this client knows when its turn comes. Without that, a hit is an
  // absolute new HP computed from the snapshot the card rendered with, and
  // two hits on one target close together (two cards, or a quick double
  // shot) both subtracted from the same starting HP — the later write
  // overwrote the earlier one. updateEntity has no compare-and-swap to lean
  // on (extensionValuesPatch only keeps OTHER keys safe), so the window is
  // closed on the client instead: the queue orders this client's writes,
  // and each sheet write's response — the sheet exactly as stored after it —
  // is what the next update reads until the roster query has caught up.
  // Writes from another Storyteller's browser still race; an INSTANCE combatant
  // is also covered there, by setOverrides rebasing HP on `expected`.
  const latestRef = useRef({ encounter, entitiesById, rosterById });
  useEffect(() => {
    latestRef.current = { encounter, entitiesById, rosterById };
  }, [encounter, entitiesById, rosterById]);
  // Per write key (the entity for a SHEET combatant — its sheet is shared by
  // every card that names it — or the combatant for an INSTANCE): the tail of
  // that key's write queue.
  const writeQueuesRef = useRef(new Map<string, Promise<unknown>>());
  // A SHEET combatant's sheet as the last updateEntity returned it, with the
  // roster's own copy at that moment: once the roster holds a different
  // object it has re-read the entity since, and is the fresher of the two.
  const writtenSheetsRef = useRef(
    new Map<
      string,
      {
        values: Record<string, EntityFieldValue>;
        rosterValues: Record<string, EntityFieldValue> | undefined;
      }
    >(),
  );

  function participantFor(combatantId: string) {
    const participant = latestRef.current.encounter?.participants.find(
      (p) => p.combatantId === combatantId,
    );
    if (!participant) {
      throw new Error("That combatant is no longer in this fight.");
    }
    return participant;
  }

  function enqueueWrite<T>(key: string, write: () => Promise<T>): Promise<T> {
    const queues = writeQueuesRef.current;
    const run = (queues.get(key) ?? Promise.resolve())
      .catch(() => undefined)
      .then(write);
    queues.set(key, run);
    void run
      .catch(() => undefined)
      .then(() => {
        if (queues.get(key) === run) queues.delete(key);
      });
    return run;
  }

  // The freshest values this client has for a combatant (see above).
  function latestValuesOf(
    participant: CombatParticipantState,
  ): Record<string, EntityFieldValue> {
    const { entitiesById: entities, rosterById: roster } = latestRef.current;
    const rosterValues = roster.get(participant.combatantId)?.extensionValues;
    if (participant.tracking === "SHEET") {
      const written = writtenSheetsRef.current.get(participant.entityId);
      if (
        written &&
        written.rosterValues ===
          entities.get(participant.entityId)?.extensionValues
      ) {
        return { ...written.values, ...participant.overrides };
      }
    }
    return rosterValues ?? {};
  }

  async function writeSheet(
    participant: CombatParticipantState,
    values: Record<string, EntityFieldValue>,
    before: Record<string, EntityFieldValue>,
  ): Promise<void> {
    // Only what this write changed, merged server-side over the sheet as it
    // is stored when the write lands — see changedKeys.
    const patch = changedKeys(values, before);
    if (Object.keys(patch).length === 0) return;
    const result = await updateEntity({
      input: { id: participant.entityId, extensionValuesPatch: patch },
    });
    if (result.error) {
      const message =
        formatGraphQLError(result.error) ?? "Something went wrong.";
      setError(message);
      // Rejects, so the card reports the refusal — it used to print the hit
      // it would have had ("6 damage to Alice") over a locked sheet.
      throw new Error(message);
    }
    const stored = result.data?.updateEntity;
    if (stored?.canViewSheet && stored.extensionValues) {
      writtenSheetsRef.current.set(participant.entityId, {
        values: stored.extensionValues as Record<string, EntityFieldValue>,
        rosterValues: latestRef.current.entitiesById.get(participant.entityId)
          ?.extensionValues,
      });
    }
  }

  function writeKeyOf(participant: CombatParticipantState): string {
    return participant.tracking === "SHEET"
      ? `entity:${participant.entityId}`
      : `combatant:${participant.combatantId}`;
  }

  async function onSaveCombatant(
    combatantId: string,
    values: Record<string, EntityFieldValue>,
  ): Promise<void> {
    const participant = participantFor(combatantId);
    await enqueueWrite(writeKeyOf(participant), async () => {
      // Diffed against the roster, the snapshot the card built `values`
      // from: against a fresher copy, every key the card merely carried
      // over would read as changed and write its stale value back.
      const before =
        latestRef.current.rosterById.get(combatantId)?.extensionValues ?? {};
      if (participant.tracking === "SHEET") {
        await writeSheet(participant, values, before);
        return;
      }
      // With the values the card computed from: a hit is worked out as an
      // absolute new HP, and two landing together would otherwise have the
      // later one overwrite the first. The plugin rebases against what it
      // stores.
      await requireMethod("setOverrides", {
        combatantId,
        overrides: values,
        expected: before,
      });
    });
  }

  async function onUpdateCombatant(
    combatantId: string,
    update: (
      latest: Record<string, EntityFieldValue>,
    ) => Record<string, EntityFieldValue>,
  ): Promise<void> {
    const first = participantFor(combatantId);
    await enqueueWrite(writeKeyOf(first), async () => {
      // Re-read at the head of the queue: the fight may have moved on while
      // this write waited.
      const participant = participantFor(combatantId);
      const latest = latestValuesOf(participant);
      const values = update(latest);
      if (participant.tracking === "SHEET") {
        await writeSheet(participant, values, latest);
        return;
      }
      await requireMethod("setOverrides", {
        combatantId,
        overrides: values,
        expected: latest,
      });
    });
  }

  // A combatant's rolls, tagged with that combatant's entity and with the
  // owning plugin's id stamped onto whatever roll kind its card declared —
  // `entityType` is what identifies that plugin (see qualifyRollKind).
  // `roll` is a stable callback, so each combatant's bound roller is stable
  // too and the memoized CombatantCard below doesn't re-render on every
  // parent render.
  //
  // A concealed combatant's rolls carry no entity (see isRollConcealed); the
  // kind is still qualified by its entityType, which only this host sees.
  const rollDiceFor = useCallback(
    (entityId: string, entityType: string, concealed = false) =>
      (input: RollDiceInput): Promise<RollDiceResult> =>
        roll({
          ...input,
          entityId: concealed ? null : entityId,
          kind: input.kind
            ? qualifyRollKind(entityType, input.kind, systemId)
            : null,
        }),
    [roll, systemId],
  );

  // A card rolling on another combatant's behalf (the target's half of an
  // opposed roll) — filed under that combatant, not the card's own.
  const onRollDiceFor = useCallback(
    (combatantId: string, input: RollDiceInput): Promise<RollDiceResult> => {
      const target = rosterById.get(combatantId);
      if (!target) {
        return Promise.reject(
          new Error("That combatant is no longer in this fight."),
        );
      }
      return rollDiceFor(
        target.entityId,
        target.entityType,
        target.rollsConcealed === true,
      )(input);
    },
    [rosterById, rollDiceFor],
  );

  // A dumb transport, on purpose: the method names and argument shapes are
  // the plugin's own contract with its own state handler (the pair
  // registered via Plugin.stateHandlers) — this shell forwards them verbatim
  // and must never grow branching on what they mean. It used to dispatch a
  // typed onApplyAction across four hardcoded Lanternfall method names, which made
  // the generic host dictate a specific plugin's server API.
  async function onCallCombatMethod(
    method: string,
    args: Record<string, unknown>,
  ): Promise<void> {
    await requireMethod(method, args);
  }

  async function onSetPendingReaction(
    reaction: PendingReactionView,
    replacing?: PendingReactionView | null,
  ): Promise<void> {
    const state = await requireMethod("setPendingReaction", {
      ...reaction,
      ...(replacing === undefined ? {} : { expected: reactionKey(replacing) }),
    });
    // A different reaction arrived first and the server kept it: say so,
    // rather than let the card believe its attack is waiting on an answer.
    const pending = state?.pendingReaction;
    if (
      pending &&
      (pending.initiatorCombatantId !== reaction.initiatorCombatantId ||
        pending.targetCombatantId !== reaction.targetCombatantId)
    ) {
      throw new Error(
        "Another attack is already waiting on a reaction — resolve or dismiss it first.",
      );
    }
  }

  async function onClearPendingReaction(
    expected?: PendingReactionView,
  ): Promise<void> {
    await requireMethod(
      "clearPendingReaction",
      expected ? { expected: reactionKey(expected) } : {},
    );
  }

  // --- Picker state (shared by the pre-combat start panel and the
  // mid-fight "Add Combatants" panel — only one is ever mounted at once) ---
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [countByEntityId, setCountByEntityId] = useState<
    Record<string, number>
  >({});
  const [visibilityByEntityId, setVisibilityByEntityId] = useState<
    Record<string, VitalsVisibility>
  >({});
  const [labelByEntityId, setLabelByEntityId] = useState<
    Record<string, string>
  >({});
  const [showAddPanel, setShowAddPanel] = useState(false);

  function toggleSelected(entityId: string) {
    setSelectedIds((current) => {
      const next = new Set(current);
      if (next.has(entityId)) {
        next.delete(entityId);
      } else {
        next.add(entityId);
      }
      return next;
    });
  }

  // Not floored here — this also drives the input's controlled `value`, and
  // flooring it would force the displayed value back to 1 on every clear,
  // corrupting the next digit typed in (clear, type "3" -> "13"). Floored to
  // at least 1 only where a count actually gets used (buildSpawns).
  function countFor(entityId: string): number {
    return countByEntityId[entityId] ?? 1;
  }

  function setCount(entityId: string, count: number) {
    setCountByEntityId((current) => ({ ...current, [entityId]: count }));
  }

  function visibilityFor(entityId: string): VitalsVisibility {
    return visibilityByEntityId[entityId] ?? "VISIBLE";
  }

  function setVisibility(entityId: string, visibility: VitalsVisibility) {
    setVisibilityByEntityId((current) => ({
      ...current,
      [entityId]: visibility,
    }));
  }

  function labelFor(entityId: string): string {
    return labelByEntityId[entityId] ?? "";
  }

  function setSpawnLabel(entityId: string, label: string) {
    setLabelByEntityId((current) => ({ ...current, [entityId]: label }));
  }

  function resetPicker() {
    setSelectedIds(new Set());
    setCountByEntityId({});
    setVisibilityByEntityId({});
    setLabelByEntityId({});
  }

  // Builds one spawn line per selected entity, seeding INSTANCE-worthy
  // combatants (a horde, or anything masked/hidden) with their starting
  // vitals through the plugin's own initialVitalsOverrides — never a
  // Lanternfall-specific field name written here. A VISIBLE, singly-spawned
  // combatant needs no seed: it defaults to SHEET tracking server-side and
  // reads its vitals from the entity directly.
  function buildSpawns(ids: string[]): SpawnLine[] {
    return ids.map((entityId) => {
      const entity = entitiesById.get(entityId);
      const count = Math.max(1, countFor(entityId));
      const vitalsVisibility = visibilityFor(entityId);
      const needsSeed = count > 1 || vitalsVisibility !== "VISIBLE";
      const label = labelFor(entityId).trim();
      return {
        entityId,
        entityType: entity?.type ?? "",
        name: entity?.name ?? entityId,
        ...(label ? { label } : {}),
        count,
        vitalsVisibility,
        initialOverrides:
          needsSeed && entity
            ? COMBAT?.combat.initialVitalsOverrides?.({
                entityType: entity.type,
                extensionValues: entity.extensionValues,
              })
            : undefined,
      };
    });
  }

  // Turn order can't be computed before combatantIds exist (a horde's
  // instances need one order slot each), so this is deliberately two steps:
  // start/addParticipants first to allocate them, THEN computeTurnOrder over
  // the real roster, THEN reorderParticipants. Other viewers may see a brief
  // unsorted flash between the two mutations.
  async function computeAndApplyOrder(
    started: CombatEncounterState,
    // Only these combatants are ordered (reinforcements); everyone already in
    // the fight keeps their place. Omitted: the whole roster (a new fight).
    onlyIds?: Set<string>,
  ) {
    if (!COMBAT?.combat.computeTurnOrder) return;
    const toOrder = onlyIds
      ? started.participants.filter((p) => onlyIds.has(p.combatantId))
      : started.participants;
    if (onlyIds && toOrder.length < 2) return;
    const order = await COMBAT.combat.computeTurnOrder({
      combatants: toOrder.map((participant) => {
        const entity = entitiesById.get(participant.entityId);
        return {
          combatantId: participant.combatantId,
          entityId: participant.entityId,
          entityType: participant.entityType,
          extensionValues: entity
            ? { ...entity.extensionValues, ...participant.overrides }
            : participant.overrides,
        };
      }),
      // computeTurnOrder is handed a bare entityId, so the combatant's type
      // is recovered from the roster it was just given above — an initiative
      // roll still reaches its plugin's own roll kind.
      // A hidden or masked combatant's initiative roll is filed without its
      // entity, like every other roll it makes (see isRollConcealed). Only
      // the entityId comes back, and several combatants can share one entity
      // (spawned instances), so any concealed one conceals the roll — filing
      // it under the entity would name the one the Storyteller is hiding.
      rollDice: (entityId, input) => {
        const sharing = started.participants.filter(
          (p) => p.entityId === entityId,
        );
        const entity = entitiesById.get(entityId);
        return rollDiceFor(
          entityId,
          sharing[0]?.entityType ?? "",
          sharing.some((p) => isRollConcealed(p, entity)),
        )(input);
      },
    });
    const combatantIds = onlyIds
      ? [
          ...started.participants
            .map((p) => p.combatantId)
            .filter((id) => !onlyIds.has(id)),
          ...order,
        ]
      : order;
    // A new fight opens on whoever the sort put first; reinforcements join
    // a fight already under way, so the active turn stays where it was.
    await callMethod("reorderParticipants", {
      combatantIds,
      ...(onlyIds ? {} : { startFromTop: true }),
    });
  }

  // The combatants are already in by the time they are ordered, so a failed
  // initiative roll must not stop what follows (the round clock) or vanish as
  // an unhandled rejection: the fight stands, unsorted, and this says why.
  async function applyOrderOrReport(
    started: CombatEncounterState,
    onlyIds?: Set<string>,
  ) {
    try {
      await computeAndApplyOrder(started, onlyIds);
    } catch (failure) {
      setError(
        `Couldn't sort the turn order. ${failure instanceof Error ? failure.message : ""}`.trim(),
      );
    }
  }

  async function startCombat() {
    if (!COMBAT || selectedIds.size === 0) return;
    await runTurnAction(() => startCombatNow());
  }

  async function startCombatNow() {
    const spawns = buildSpawns([...selectedIds]);
    const { ok, state: started } = await runMethod("start", { spawns });
    // A refused start keeps the picks: the labels, counts and visibilities
    // set up for a horde are the Storyteller's work, and a retry needs them.
    if (!ok) return;
    resetPicker();
    if (!started) return;

    await applyOrderOrReport(started);

    // Fired from the Storyteller's own click, never from the subscription effect —
    // every connected client receives that event, so driving it from there
    // would have all of them race to mutate the same timer.
    if (roundTimer) {
      await advanceTimerRound({ id: roundTimer.id, round: started.round });
      await startTimer({ id: roundTimer.id });
    }
  }

  async function addReinforcements() {
    if (!COMBAT || selectedIds.size === 0) return;
    // Same guard as Start/Next/End: a double-click added the horde twice.
    await runTurnAction(() => addReinforcementsNow());
  }

  async function addReinforcementsNow() {
    const spawns = buildSpawns([...selectedIds]);
    const before = new Set(encounter?.participants.map((p) => p.combatantId));
    const { ok, state: updated } = await runMethod("addParticipants", {
      spawns,
    });
    if (!ok) return;
    resetPicker();
    setShowAddPanel(false);
    if (updated) {
      // Reinforcements join after everyone already fighting, ordered among
      // themselves. Re-sorting the whole roster threw away the Storyteller's own
      // ordering and slid combatants behind the turn pointer, skipping them
      // for the round.
      const arrivals = new Set(
        updated.participants
          .map((p) => p.combatantId)
          .filter((id) => !before.has(id)),
      );
      await applyOrderOrReport(updated, arrivals);
    }
  }

  async function removeCombatant(combatantId: string) {
    const before = encounter;
    // The clock run this click saw, captured before the encounter moves —
    // see advanceTurnNow for why the advance below is conditional on it.
    const viewedStartedAt = roundTimer?.startedAt ?? null;
    const updated = await callMethod("removeParticipant", { combatantId });
    // Removing the acting combatant hands the turn on (and can end the
    // round), exactly as Next Turn does — so the round clock follows, or the
    // next combatant inherited the leftover time.
    if (roundTimer && before && updated && turnMoved(before, updated)) {
      await advanceTimerRound({
        id: roundTimer.id,
        round: updated.round,
        expectedStartedAt: viewedStartedAt,
      });
    }
  }

  // Writes an INSTANCE-tracked combatant's current (merged) vitals back to
  // its entity, then clears the now-redundant instance copy — the necromancer
  // who flees wounded and comes back next session, per the plan's "Save to
  // sheet" action. Two separate writes because entity mutation and
  // encounter-state mutation are two different subsystems; nothing here
  // assumes they're atomic.
  async function commitToSheet(combatantId: string) {
    const participant = encounter?.participants.find(
      (p) => p.combatantId === combatantId,
    );
    const combatant = rosterById.get(combatantId);
    if (!participant || !combatant || participant.tracking !== "INSTANCE") {
      return;
    }
    // Only the instance's own values, merged over the sheet as stored — the
    // rest of the sheet is whatever the entity says now, not what the roster
    // last read.
    // The plugin says which overrides belong on the shared stat block at all
    // — a state of this one body (a death, say) would poison every later
    // spawn of it.
    const patch =
      COMBAT?.combat.sheetCommitOverrides?.(participant.overrides) ??
      participant.overrides;
    // A combatant that fell with nothing but its vigor recorded has nothing
    // the shared sheet should take.
    if (Object.keys(patch).length === 0) {
      setError("There is nothing to save to the sheet for this combatant.");
      return;
    }
    const result = await updateEntity({
      input: {
        id: participant.entityId,
        extensionValuesPatch: patch,
      },
    });
    if (result.error) {
      setError(formatGraphQLError(result.error) ?? "Something went wrong.");
      return;
    }
    // Only what was written back: the rest (a death, say) stays this body's.
    await callMethod("clearOverrides", {
      combatantId,
      keys: Object.keys(patch),
    });
  }

  // A horde's instances share one stat block, so writing one back would hand
  // its wounds to every other instance and every later spawn. Only a
  // combatant fighting alone as its entity may be saved to the sheet.
  function canCommitToSheet(participant: CombatParticipantState): boolean {
    return (
      participant.tracking === "INSTANCE" &&
      (encounter?.participants.filter(
        (p) => p.entityId === participant.entityId,
      ).length ?? 0) === 1
    );
  }

  // Inline rename on the Storyteller's roster row.
  const [renaming, setRenaming] = useState<{
    combatantId: string;
    label: string;
  } | null>(null);

  async function saveRename() {
    if (!renaming) return;
    const label = renaming.label.trim();
    if (!label) return;
    const ok = (
      await runMethod("setLabel", { combatantId: renaming.combatantId, label })
    ).ok;
    if (ok) setRenaming(null);
  }

  async function changeVitalsVisibility(
    combatantId: string,
    vitalsVisibility: VitalsVisibility,
  ) {
    await callMethod("setVitalsVisibility", { combatantId, vitalsVisibility });
  }

  async function changeMaskStyle(maskStyle: string) {
    await callMethod("setMaskStyle", { maskStyle });
  }

  // Drag-to-reorder, additive to the arrow buttons below rather than a
  // replacement for them: the handle's own ArrowUp/Down only work once it has
  // focus, which a touch pointer cannot give it, so the buttons stay as the
  // pointer-free path. useListReorder's own note names this window as the
  // precedent for exactly that.
  //
  // `callMethod` is redefined every render and the hook syncs `onMove` into a
  // ref inside an effect keyed on it, so it goes through a ref here rather
  // than making that effect re-run on every render of a live fight.
  const callMethodRef = useRef(callMethod);
  // Written in an effect rather than during render: a ref assignment in the
  // render body is what react-hooks/refs rejects, and after-every-render is
  // soon enough — the only reader is a drop handler, which cannot fire before
  // the render that produced the handle has committed.
  useEffect(() => {
    callMethodRef.current = callMethod;
  });

  const handleReorderDrop = useCallback(
    (_movedId: string, _afterId: string | null, nextIds: string[]) => {
      // The whole new order, not a swap: reorderParticipants takes any
      // permutation of the current set, and the aggregate re-anchors the turn
      // pointer to whoever was acting. `afterId` is for anchored APIs like
      // moveEvent; this one restates the list. combatantIds, not entityIds —
      // participantIds above is already keyed by combatantId, and this must
      // match what reorderParticipants (and moveParticipant, below) send.
      void callMethodRef.current("reorderParticipants", {
        combatantIds: nextIds,
      });
    },
    [],
  );

  const { handleProps, announcement } = useListReorder({
    containerRef: scrollAreaRef,
    itemIds: participantIds,
    enabled: isWriter && encounter !== null,
    draggingClassName: styles.dragging,
    dropIndicatorClassName: styles.dropAfter,
    onMove: handleReorderDrop,
  });

  async function moveParticipant(index: number, direction: -1 | 1) {
    if (!encounter) return;
    const nextIndex = index + direction;
    if (nextIndex < 0 || nextIndex >= encounter.participants.length) return;
    const ids = encounter.participants.map((p) => p.combatantId);
    [ids[index], ids[nextIndex]] = [ids[nextIndex], ids[index]];
    await callMethod("reorderParticipants", { combatantIds: ids });
  }

  async function advanceTurn() {
    await runTurnAction(() => advanceTurnNow());
  }

  async function advanceTurnNow() {
    // The turn the Storyteller is looking at, as a compare-and-swap (the same one
    // the round clock's auto-advance uses): a click landing after the clock
    // or another Storyteller already moved it would otherwise skip a combatant.
    const viewed = encounter ? activeTurn(encounter) : null;
    // The clock run the Storyteller is looking at, captured before the turn moves.
    const viewedStartedAt = roundTimer?.startedAt ?? null;
    const advanced = await callMethod(
      "advanceTurn",
      viewed
        ? {
            expectedRound: viewed.round,
            expectedCombatantId: viewed.combatantId,
          }
        : {},
    );
    if (advanced && viewed && !advancedOneStepFrom(viewed, advanced)) {
      setError("The turn had already moved on — nothing was skipped.");
      return;
    }

    // Restarts on every TURN, not every round — that's what a shot clock is —
    // while mirroring the encounter's own round number so the two can't drift
    // apart. Passing the round explicitly (rather than letting the timer
    // increment itself) is exactly what advanceCampaignTimerRound's optional
    // `round` argument exists for: a turn advance mid-round leaves the number
    // alone and only resets the clock.
    //
    // Conditional on the clock run captured above, like RoundClockAutoAdvance.
    // A lost compare-and-swap whose winner left the encounter exactly one step
    // past `viewed` is indistinguishable from our own win by the encounter
    // alone — and the winner has already restarted the clock, so an
    // unconditional advance here reset it a second time.
    if (roundTimer && advanced) {
      await advanceTimerRound({
        id: roundTimer.id,
        round: advanced.round,
        expectedStartedAt: viewedStartedAt,
      });
    }
  }

  async function endCombat() {
    await runTurnAction(async () => {
      const { ok } = await runMethod("end", {});

      // Back to stopped at round 1 — encounter state doesn't outlive the
      // fight. Only once the fight has actually ended: a refused `end` used
      // to reset the clock on a combat that was still running.
      if (ok && roundTimer) {
        await resetTimer({ id: roundTimer.id });
      }
    });
  }

  // windowCatalog.ts already hides this window when nothing provides combat,
  // so this is the belt-and-braces path (a directly restored layout, say)
  // rather than something a user normally reaches.
  if (!COMBAT) {
    return (
      <div className={styles.wrap}>
        <div className={styles.scrollArea}>
          <div className={styles.startPanel}>
            <p className={styles.hint}>
              No installed game system provides combat.
            </p>
          </div>
        </div>
      </div>
    );
  }

  // Several live sessions: a writer's every roll is refused until they say
  // which scene it belongs to, so the choice has to be offered where the rolls
  // are made — the Dice Rolls window may be turned off for this campaign. On
  // the start screen too: starting a fight can roll initiative, and a Storyteller
  // who only learned of the choice from the refusal had to start twice.
  const rollSessionPicker =
    isWriter && liveRollSessions.length > 1 ? (
      <RollSessionPicker
        id="combat-roll-session"
        liveSessions={liveRollSessions}
        chosenSessionId={chosenRollSessionId}
        onChoose={chooseRollSession}
        hint={
          needsSessionChoice
            ? "Choose which session this fight's rolls go to."
            : undefined
        }
      />
    ) : null;

  const Scene = COMBAT_SCENE_COMPONENTS[campaignData?.campaign?.systemId ?? ""];

  return (
    <div className={styles.wrap}>
      <FormError>
        {error ??
          (encounter && stateError
            ? "Couldn't refresh the fight. It may be out of date."
            : null)}
      </FormError>
      <VisuallyHidden aria-live="polite">{announcement}</VisuallyHidden>

      <div className={styles.scrollArea} ref={scrollAreaRef}>
        {!encounter && stateError ? (
          // Unknown, not absent: offering Start here could replace a fight
          // that is still running.
          <EmptyState
            variant="panel"
            role="alert"
            title="Couldn't load combat."
            action={<Button onClick={refresh}>Try again</Button>}
          >
            {formatGraphQLError(stateError)}
          </EmptyState>
        ) : !encounter ? (
          <div className={styles.startPanel}>
            <p className={styles.hint}>
              No active combat.{" "}
              {isWriter
                ? "Select combatants to begin."
                : "Waiting for the Storyteller to start combat."}
            </p>
            {isWriter ? (
              <>
                <CombatantPicker
                  entities={entities}
                  selectedIds={selectedIds}
                  toggleSelected={toggleSelected}
                  countFor={countFor}
                  setCount={setCount}
                  visibilityFor={visibilityFor}
                  setVisibility={setVisibility}
                  labelFor={labelFor}
                  setLabel={setSpawnLabel}
                />
                {rollSessionPicker}
                <Button
                  type="button"
                  disabled={selectedIds.size === 0 || turnActionBusy}
                  onClick={startCombat}
                >
                  <Icon icon={Swords} size={16} aria-hidden="true" /> Start
                  Combat
                </Button>
              </>
            ) : null}
          </div>
        ) : (
          <div className={styles.encounter}>
            <div className={styles.header}>
              <Badge variant="accent">
                <Icon icon={Swords} size={14} aria-hidden="true" />
                Round {encounter.round}
              </Badge>
              {isWriter ? (
                <div className={styles.headerActions}>
                  <Button
                    type="button"
                    variant="text"
                    onClick={() => setShowAddPanel((current) => !current)}
                  >
                    <Icon icon={Plus} size={14} aria-hidden="true" /> Add
                    Combatants
                  </Button>
                  <Button
                    type="button"
                    disabled={turnActionBusy}
                    onClick={advanceTurn}
                  >
                    Next Turn
                  </Button>
                  <Button
                    type="button"
                    variant="destructive"
                    disabled={turnActionBusy}
                    onClick={endCombat}
                  >
                    End Combat
                  </Button>
                  {encounter.participants.some(
                    (p) => p.vitalsVisibility === "MASKED",
                  ) ? (
                    <Select
                      aria-label="Masked vitals"
                      value={encounter.maskStyle ?? "BAND"}
                      onChange={(event) =>
                        void changeMaskStyle(event.target.value)
                      }
                    >
                      {MASK_STYLE_OPTIONS.map((option) => (
                        <option key={option.value} value={option.value}>
                          {option.label}
                        </option>
                      ))}
                    </Select>
                  ) : null}
                  {rollSessionPicker}
                </div>
              ) : null}
            </div>

            {isWriter && showAddPanel ? (
              <div className={styles.startPanel}>
                <CombatantPicker
                  entities={entities}
                  selectedIds={selectedIds}
                  toggleSelected={toggleSelected}
                  countFor={countFor}
                  setCount={setCount}
                  visibilityFor={visibilityFor}
                  setVisibility={setVisibility}
                  labelFor={labelFor}
                  setLabel={setSpawnLabel}
                />
                <Button
                  type="button"
                  disabled={selectedIds.size === 0 || turnActionBusy}
                  onClick={addReinforcements}
                >
                  <Icon icon={Plus} size={16} aria-hidden="true" /> Add to
                  Combat
                </Button>
              </div>
            ) : null}

            {Scene ? (
              // No fallback in either place: the roster below is the fight,
              // and a scene that is loading or broken only leaves it bare.
              <ErrorBoundary resetKey={encounter.id} fallback={() => null}>
                <Suspense fallback={null}>
                  <Scene
                    campaignId={campaignId}
                    encounterId={encounter.id}
                    isWriter={isWriter}
                    participants={targetableRoster}
                    currentCombatantId={
                      encounter.participants[encounter.currentIndex]
                        ?.combatantId ?? null
                    }
                    onCallCombatMethod={onCallCombatMethod}
                  />
                </Suspense>
              </ErrorBoundary>
            ) : null}

            <ul className={styles.roster}>
              {encounter.participants.map((participant, index) => {
                const combatant = rosterById.get(participant.combatantId);
                if (!combatant) return null;
                const isCurrentTurn = index === encounter.currentIndex;
                // COMBATANT_CARD_COMPONENTS's Record value type has no
                // `| undefined` variant, so an unregistered entityType would
                // type as "always defined" — cardComponent() (below) reads
                // through a helper typed to admit the real possibility of a
                // miss, so checking it isn't flagged as a pointless "did you
                // mean to call it?" condition.
                const Component = cardComponent(
                  combatant.entityType,
                  campaignData?.campaign?.systemId,
                );
                // A MASKED (not HIDDEN) combatant naming a STORYTELLER-only
                // entity is deliberately still on the roster, but this
                // viewer's Combatants query never returned that entity —
                // there is nothing to hand a real card, only the redacted
                // participant/summary data. Same fallback as an
                // unregistered entityType.
                const entityFetchable = entitiesById.has(participant.entityId);
                // Fetchable but sheet-redacted: the server returned the
                // entity with extensionValues stripped to {} (canViewSheet
                // false — a player reading another character's numbers), so
                // a real card would draw an all-zero stat block. Same
                // name-only fallback as an unfetchable entity.
                const sheetViewable =
                  entitiesById.get(participant.entityId)?.canViewSheet === true;

                return (
                  <li
                    key={participant.combatantId}
                    data-reorder-id={participant.combatantId}
                    className={
                      isCurrentTurn
                        ? `${styles.rosterRow} ${styles.currentTurn}`
                        : styles.rosterRow
                    }
                  >
                    <div className={styles.rosterHeader}>
                      <div className={styles.rosterIdentity}>
                        {isWriter ? (
                          <span
                            className={styles.dragHandle}
                            role="button"
                            tabIndex={0}
                            aria-label={`Reorder ${combatant.entityName}`}
                            title="Drag to reorder, or use the arrow keys"
                            {...handleProps(participant.combatantId)}
                          >
                            <Icon
                              icon={GripVertical}
                              size={14}
                              aria-hidden="true"
                            />
                          </span>
                        ) : null}
                        <span className={styles.turnOrderBadge}>
                          {index + 1}
                        </span>
                        {renaming?.combatantId === participant.combatantId ? (
                          <form
                            className={styles.renameForm}
                            onSubmit={(event) => {
                              event.preventDefault();
                              void saveRename();
                            }}
                          >
                            <Input
                              aria-label={`Rename ${combatant.entityName}`}
                              autoFocus
                              maxLength={60}
                              value={renaming.label}
                              onChange={(event) =>
                                setRenaming({
                                  combatantId: participant.combatantId,
                                  label: event.target.value,
                                })
                              }
                              onKeyDown={(event) => {
                                if (event.key === "Escape") {
                                  // Claimed here, or the window's focus trap
                                  // also reads it as "close the window" — and
                                  // the Combat window has no unsaved-changes
                                  // prompt to catch that.
                                  event.preventDefault();
                                  event.stopPropagation();
                                  setRenaming(null);
                                }
                              }}
                            />
                            <IconButton
                              icon={Check}
                              label="Save name"
                              type="submit"
                              disabled={!renaming.label.trim()}
                            />
                            <IconButton
                              icon={X}
                              label="Cancel rename"
                              onClick={() => setRenaming(null)}
                            />
                          </form>
                        ) : (
                          <span className={styles.rosterName}>
                            {combatant.entityName}
                          </span>
                        )}
                        {isCurrentTurn ? (
                          <span className={styles.currentTurnPill}>
                            <Icon icon={Play} size={11} aria-hidden="true" />
                            Current Turn
                          </span>
                        ) : null}
                      </div>
                      {isWriter ? (
                        <div className={styles.reorderButtons}>
                          {participant.tracking === "INSTANCE" ? (
                            <Select
                              aria-label={`Vitals for ${combatant.entityName}`}
                              value={participant.vitalsVisibility}
                              onChange={(event) =>
                                void changeVitalsVisibility(
                                  participant.combatantId,
                                  event.target.value as VitalsVisibility,
                                )
                              }
                            >
                              {VITALS_VISIBILITY_OPTIONS.map((option) => (
                                <option key={option.value} value={option.value}>
                                  {option.label}
                                </option>
                              ))}
                            </Select>
                          ) : null}
                          <IconButton
                            icon={Pencil}
                            label={`Rename ${combatant.entityName}`}
                            onClick={() =>
                              setRenaming({
                                combatantId: participant.combatantId,
                                label: participant.label,
                              })
                            }
                          />
                          {canCommitToSheet(participant) ? (
                            <IconButton
                              icon={Save}
                              label="Save to sheet"
                              onClick={() =>
                                commitToSheet(participant.combatantId)
                              }
                            />
                          ) : null}
                          <IconButton
                            icon={ArrowUp}
                            label="Move earlier"
                            disabled={index === 0}
                            onClick={() => moveParticipant(index, -1)}
                          />
                          <IconButton
                            icon={ArrowDown}
                            label="Move later"
                            disabled={
                              index === encounter.participants.length - 1
                            }
                            onClick={() => moveParticipant(index, 1)}
                          />
                          <IconButton
                            icon={X}
                            label="Remove from combat"
                            onClick={() =>
                              removeCombatant(participant.combatantId)
                            }
                          />
                        </div>
                      ) : null}
                    </div>
                    {Component &&
                    entityFetchable &&
                    sheetViewable &&
                    !missingCombatantIds.has(participant.combatantId) ? (
                      <Suspense fallback={<EmptyState>Loading…</EmptyState>}>
                        <Component
                          combatantId={combatant.combatantId}
                          entityId={combatant.entityId}
                          entityType={combatant.entityType}
                          entityName={combatant.entityName}
                          campaignId={campaignId}
                          extensionValues={combatant.extensionValues}
                          isWriter={isWriter}
                          viewerOwnsCombatant={
                            !isWriter &&
                            role === "PLAYER" &&
                            viewerId !== null &&
                            entitiesById.get(participant.entityId)
                              ?.ownerUserId === viewerId
                          }
                          ownerPlayerName={
                            isWriter
                              ? (actingPlayerNames.get(
                                  entitiesById.get(participant.entityId)
                                    ?.ownerUserId ?? "",
                                ) ?? null)
                              : null
                          }
                          isCurrentTurn={isCurrentTurn}
                          combatMode={combatMode}
                          participant={participant}
                          participants={targetableRoster}
                          pendingReaction={encounter.pendingReaction}
                          onSaveCombatant={onSaveCombatant}
                          onUpdateCombatant={onUpdateCombatant}
                          onRollDice={rollDiceFor(
                            combatant.entityId,
                            combatant.entityType,
                            combatant.rollsConcealed === true,
                          )}
                          onRollDiceFor={onRollDiceFor}
                          onCallCombatMethod={onCallCombatMethod}
                          onSetPendingReaction={onSetPendingReaction}
                          onClearPendingReaction={onClearPendingReaction}
                        />
                      </Suspense>
                    ) : (
                      <PlainCombatantRow
                        {...combatant}
                        missing={missingCombatantIds.has(
                          participant.combatantId,
                        )}
                      />
                    )}
                  </li>
                );
              })}
            </ul>
          </div>
        )}
      </div>
    </div>
  );
}
