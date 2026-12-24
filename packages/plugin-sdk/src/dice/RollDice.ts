import type {
  DiceRollGroupInput,
  DiceRollGroupResult,
} from "@campaignos/domain";

// One NdM term of a dice roll. These used to be hand-written mirrors of
// apps/api's RollDiceGroupInput/DiceRollGroup GraphQL types; they are now
// aliases of the domain aggregate's own shapes, which those GraphQL types
// are themselves derived from. The constraint the old mirrors were written
// for still holds and is still met: this package must not depend on the
// api's *generated codegen*, and the eager `Plugin` root export must stay
// importable server-side. `@campaignos/domain` is neither — it is
// framework-free, this package already depends on it (see
// entity/EntityExtension.ts), and it already reaches the browser through
// exactly this path.
//
// Lives under ./dice rather than ./ui because both the UI slot contracts
// (CharacterSheetSlotProps, CombatantCardSlotProps) and the non-UI
// CombatExtension on the eager `Plugin` root export need it — and the root
// export must stay importable server-side, where ./ui is not.
export type DiceRollGroupSpec = DiceRollGroupInput;

// Note the `sign: 1 | -1` this inherits from the domain: a roll result
// arriving from the GraphQL API carries a plain `Int` there, so the host
// narrows it once at that boundary (apps/web's normalizeDiceRollGroups)
// rather than widening this type — and every plugin downstream of it —
// to `number`.
export type DiceRollGroupOutcome = DiceRollGroupResult;

export interface RollDiceInput {
  // A short human-readable note for the dice-roll log, e.g. "Handful of
  // dice". Prose only: a roll whose *kind* matters declares it through
  // `kind`/`metadata` below, and never encodes context in here.
  label?: string;
  // Names which of the rolling plugin's registered roll kinds this is (see
  // RollKindDefinition), unqualified — the host namespaces it with the
  // plugin's own manifest id before it reaches the API, the same way
  // PluginStateStore binds `pluginId` for a state handler. Omitted for an
  // ad hoc roll with no kind.
  kind?: string;
  // That kind's own context payload — whatever its RollKindDefinition's
  // `parseMetadata` accepts. Serialized by the host; must be JSON-safe.
  // Meaningless (and rejected) without `kind`.
  metadata?: unknown;
  groups: DiceRollGroupSpec[];
  modifier?: number;
}

export interface RollDiceResult {
  groups: DiceRollGroupOutcome[];
  total: number;
  // The persisted roll's id, for a plugin that has to point its server-side
  // state handler at the roll it just made (a member answering a reaction:
  // the handler re-reads the roll through CampaignDiceRollLog rather than
  // trusting the outcome the client worked out). Optional so an older host
  // still satisfies the type; a card that needs it refuses without it.
  id?: string;
}
