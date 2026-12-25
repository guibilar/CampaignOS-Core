import { Id, ValidationError } from "@campaignos/domain";
import type {
  EntityFieldValue,
  PluginStateActor,
  PluginStateHandler,
  PluginStateHandlerDeps,
  PluginStateViewer,
} from "@campaignos/plugin-sdk";
import {
  addSpawns,
  advanceTurn,
  COMBAT_ENCOUNTER_STATE_KEY as KEY,
  MASK_STYLES,
  numberMasked,
  redactEncounter,
  removeParticipant,
  reorder,
  setVisibility,
  updateParticipant,
  VITALS_KEYS,
  VITALS_VISIBILITIES,
  type Encounter,
  type Spawn,
} from "./encounter";
import { limitVigor } from "../sheets/attributes";

const TRACKINGS = ["SHEET", "INSTANCE"] as const;
const MAX_TEXT = 200;
const MAX_SPAWN_COUNT = 20;

type Args = Record<string, unknown>;

// Every argument comes from a client, so each one is checked before use.

function object(value: unknown, name: string): Args {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    throw new ValidationError(`Combat ${name} must be a JSON object.`);
  }
  return value as Args;
}

function parseArgs(argsJson: string): Args {
  let parsed: unknown;
  try {
    parsed = JSON.parse(argsJson);
  } catch {
    parsed = null;
  }
  return object(parsed, "action args");
}

function text(args: Args, key: string): string {
  const value = args[key];
  if (
    typeof value !== "string" ||
    value.trim() === "" ||
    value.length > MAX_TEXT
  ) {
    throw new ValidationError(
      `Combat arg '${key}' must be text of at most ${MAX_TEXT} characters.`,
    );
  }
  return value;
}

function oneOf<T extends string>(
  args: Args,
  key: string,
  options: readonly T[],
): T {
  const value = args[key];
  if (!options.includes(value as T)) {
    throw new ValidationError(
      `Combat arg '${key}' must be one of: ${options.join(", ")}.`,
    );
  }
  return value as T;
}

function list(args: Args, key: string): unknown[] {
  const value = args[key];
  if (!Array.isArray(value) || value.length === 0 || value.length > 60) {
    throw new ValidationError(`Combat arg '${key}' must list 1 to 60 items.`);
  }
  return value;
}

/** Only vigor belongs to one combatant. The rest of a sheet stays on the sheet. */
function vigorValues(
  raw: unknown,
  name: string,
): Record<string, EntityFieldValue> {
  const source = object(raw, name);
  const entries = ["vigorCurrent", "vigorMax"]
    .filter((key) => source[key] !== undefined)
    .map((key) => [key, source[key]] as const);
  const valid = entries.every(
    ([, value]) =>
      value === null ||
      (typeof value === "number" && Number.isFinite(value) && value >= 0),
  );
  if (!valid) {
    throw new ValidationError(
      `Combat ${name} must hold vigor as numbers of 0 or more.`,
    );
  }
  return Object.fromEntries(entries) as Record<string, EntityFieldValue>;
}

function spawnFrom(raw: unknown): Spawn {
  const args = object(raw, "spawn");
  const count = args.count;
  if (
    !Number.isInteger(count) ||
    (count as number) < 1 ||
    (count as number) > MAX_SPAWN_COUNT
  ) {
    throw new ValidationError(
      `A spawn's count must be from 1 to ${MAX_SPAWN_COUNT}.`,
    );
  }
  return {
    entityId: text(args, "entityId"),
    entityType: text(args, "entityType"),
    name: text(args, "name"),
    count: count as number,
    ...(args.label ? { label: text(args, "label") } : {}),
    ...(args.tracking ? { tracking: oneOf(args, "tracking", TRACKINGS) } : {}),
    ...(args.vitalsVisibility
      ? {
          vitalsVisibility: oneOf(
            args,
            "vitalsVisibility",
            VITALS_VISIBILITIES,
          ),
        }
      : {}),
    ...(args.initialOverrides
      ? { initialOverrides: vigorValues(args.initialOverrides, "overrides") }
      : {}),
  };
}

/**
 * Two people can hit the same combatant at once, and each sends the vigor they
 * computed from what they last saw. Applying the difference keeps both hits.
 */
function rebaseVigor(
  stored: Record<string, EntityFieldValue>,
  patch: Record<string, EntityFieldValue>,
  expected: Record<string, EntityFieldValue>,
): Record<string, EntityFieldValue> {
  const { vigorCurrent: now } = stored;
  const { vigorCurrent: next } = patch;
  const { vigorCurrent: seen } = expected;
  if (
    typeof now !== "number" ||
    typeof next !== "number" ||
    typeof seen !== "number"
  ) {
    return patch;
  }
  return {
    ...patch,
    vigorCurrent: limitVigor(
      now + next - seen,
      now,
      patch.vigorMax ?? stored.vigorMax,
    ),
  };
}

export class EncounterStateHandler implements PluginStateHandler {
  constructor(
    private readonly deps: Pick<PluginStateHandlerDeps, "store" | "entities">,
  ) {}

  load(campaignId: string): Promise<string | null> {
    return this.deps.store.load(campaignId, KEY);
  }

  redactForViewer(
    state: string | null,
    viewer: PluginStateViewer,
  ): string | null {
    if (state === null) return null;
    try {
      return JSON.stringify(
        redactEncounter(JSON.parse(state) as Encounter, viewer),
      );
    } catch {
      return null; // An unreadable encounter shows nothing, never everything.
    }
  }

  async invoke(
    campaignId: string,
    method: string,
    argsJson: string,
    actor: PluginStateActor,
  ): Promise<string | null> {
    if (!actor.isWriter) {
      throw new ValidationError("Only the Storyteller can run combat.");
    }
    const args = parseArgs(argsJson);

    if (method === "end") {
      await this.deps.store.clear(campaignId, KEY);
      return null;
    }
    if (method === "start") {
      const spawns = await this.spawns(campaignId, args);
      const encounter = addSpawns(
        {
          id: Id.create().toString(),
          campaignId,
          round: 1,
          currentIndex: 0,
          participants: [],
          pendingReaction: null,
          spawnCounts: {},
          maskStyle: "BAND",
          updatedAt: "",
        },
        spawns,
        () => Id.create().toString(),
      );
      return this.deps.store.modify(campaignId, KEY, (current) => {
        if (current !== null) {
          throw new ValidationError("This campaign already has a combat.");
        }
        return this.encode(numberMasked(encounter));
      });
    }

    const spawns =
      method === "addParticipants" ? await this.spawns(campaignId, args) : [];
    return this.deps.store.modify(campaignId, KEY, (current) => {
      if (current === null) {
        throw new ValidationError("There is no combat in this campaign.");
      }
      const encounter = JSON.parse(current) as Encounter;
      const next = numberMasked(this.apply(encounter, method, args, spawns));
      return next === encounter ? undefined : this.encode(next);
    });
  }

  private encode(encounter: Encounter): string {
    return JSON.stringify({
      ...encounter,
      updatedAt: new Date().toISOString(),
    });
  }

  private apply(
    encounter: Encounter,
    method: string,
    args: Args,
    spawns: Spawn[],
  ): Encounter {
    switch (method) {
      case "addParticipants":
        return addSpawns(encounter, spawns, () => Id.create().toString());
      case "removeParticipant":
        return removeParticipant(encounter, text(args, "combatantId"));
      case "reorderParticipants":
        return reorder(
          encounter,
          list(args, "combatantIds").map(String),
          args.startFromTop === true,
        );
      case "advanceTurn": {
        // Two clients can both end the same turn. The second one is a no-op.
        const acting = encounter.participants[encounter.currentIndex];
        const stale =
          args.expectedRound !== undefined &&
          (args.expectedRound !== encounter.round ||
            args.expectedCombatantId !== acting?.combatantId);
        return stale ? encounter : advanceTurn(encounter);
      }
      case "setLabel": {
        const label = text(args, "label").trim();
        return updateParticipant(encounter, text(args, "combatantId"), (p) => ({
          ...p,
          label,
          state: { ...p.state, customLabel: true },
        }));
      }
      case "setVitalsVisibility": {
        const vitalsVisibility = oneOf(
          args,
          "vitalsVisibility",
          VITALS_VISIBILITIES,
        );
        return setVisibility(
          encounter,
          text(args, "combatantId"),
          vitalsVisibility,
        );
      }
      case "setMaskStyle":
        return {
          ...encounter,
          maskStyle: oneOf(args, "maskStyle", MASK_STYLES),
        };
      case "setOverrides": {
        const patch = vigorValues(args.overrides, "overrides");
        const expected = vigorValues(args.expected ?? {}, "expected values");
        return updateParticipant(encounter, text(args, "combatantId"), (p) => ({
          ...p,
          overrides: {
            ...p.overrides,
            ...rebaseVigor(p.overrides, patch, expected),
          },
        }));
      }
      case "clearOverrides": {
        const keys =
          args.keys === undefined ? null : list(args, "keys").map(String);
        return updateParticipant(encounter, text(args, "combatantId"), (p) => ({
          ...p,
          overrides: Object.fromEntries(
            Object.entries(p.overrides).filter(
              ([key]) =>
                (keys !== null && !keys.includes(key)) ||
                // Players read a word made from these. Without them it turns
                // to "unknown" until the next hit.
                (p.vitalsVisibility !== "VISIBLE" && VITALS_KEYS.includes(key)),
            ),
          ),
        }));
      }
      default:
        throw new ValidationError(`Unknown combat method '${method}'.`);
    }
  }

  /** The spawns, once each one names an entity of this campaign. */
  private async spawns(campaignId: string, args: Args): Promise<Spawn[]> {
    const spawns = list(args, "spawns").map(spawnFrom);
    const ids = [...new Set(spawns.map((spawn) => spawn.entityId))];
    const found = await this.deps.entities.entityIdsIn(campaignId, ids);
    if (found.length !== ids.length) {
      throw new ValidationError(
        "Every combatant must be an entity of this campaign.",
      );
    }
    return spawns;
  }
}

export function createEncounterStateHandler(
  deps: PluginStateHandlerDeps,
): PluginStateHandler {
  return new EncounterStateHandler(deps);
}
