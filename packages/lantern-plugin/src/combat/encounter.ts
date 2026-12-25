import { ValidationError } from "@campaignos/domain";
import type {
  EntityFieldValue,
  PluginStateViewer,
} from "@campaignos/plugin-sdk";
import type {
  CombatParticipantView,
  VitalsVisibility,
} from "@campaignos/plugin-sdk/ui";

export const COMBAT_ENCOUNTER_STATE_KEY = "combatEncounter";

export const MAX_PARTICIPANTS = 60;
export const MASK_STYLES = ["BAND", "UNKNOWN"] as const;
export const VITALS_VISIBILITIES = ["VISIBLE", "MASKED", "HIDDEN"] as const;

export type MaskStyle = (typeof MASK_STYLES)[number];

/** The encounter as stored, and as the host's Combat window reads it. */
export interface Encounter {
  id: string;
  campaignId: string;
  round: number;
  /** -1 only in a redacted view: the acting combatant is hidden. */
  currentIndex: number;
  participants: CombatParticipantView[];
  pendingReaction: null;
  spawnCounts: Record<string, number>;
  maskStyle: MaskStyle;
  updatedAt: string;
}

export interface Spawn {
  entityId: string;
  entityType: string;
  name: string;
  label?: string;
  count: number;
  tracking?: "SHEET" | "INSTANCE";
  vitalsVisibility?: VitalsVisibility;
  initialOverrides?: Record<string, EntityFieldValue>;
}

/**
 * Adds combatants. A hidden spawn has a counter of its own, because a gap in
 * the visible numbers ("Rat 1", "Rat 3") tells the players that one is missing.
 */
export function addSpawns(
  encounter: Encounter,
  spawns: readonly Spawn[],
  createId: () => string,
): Encounter {
  const added = spawns.reduce((sum, spawn) => sum + spawn.count, 0);
  if (encounter.participants.length + added > MAX_PARTICIPANTS) {
    throw new ValidationError(
      `Combat may have at most ${MAX_PARTICIPANTS} participants.`,
    );
  }
  const spawnCounts = { ...encounter.spawnCounts };
  const created = spawns.flatMap((spawn) => {
    const vitalsVisibility = spawn.vitalsVisibility ?? "VISIBLE";
    const hidden = vitalsVisibility === "HIDDEN";
    const counter = hidden ? `${spawn.entityId}#hidden` : spawn.entityId;
    const before = spawnCounts[counter] ?? 0;
    spawnCounts[counter] = before + spawn.count;
    const name = spawn.label?.trim() || spawn.name;
    const alone = !hidden && spawn.count === 1 && before === 0;

    return Array.from({ length: spawn.count }, (_, index) => ({
      combatantId: createId(),
      entityId: spawn.entityId,
      entityType: spawn.entityType,
      label: alone
        ? name
        : `${name} ${hidden ? `(hidden ${before + index + 1})` : before + index + 1}`,
      tracking:
        spawn.tracking ??
        (spawn.count > 1 || vitalsVisibility !== "VISIBLE"
          ? ("INSTANCE" as const)
          : ("SHEET" as const)),
      overrides: { ...spawn.initialOverrides },
      vitalsVisibility,
      vitalsBand: null,
      state: spawn.label?.trim() ? { customLabel: true } : {},
    }));
  });
  return {
    ...encounter,
    participants: [...encounter.participants, ...created],
    spawnCounts,
  };
}

const HIDDEN_NUMBER = / \(hidden \d+\)$/;

/**
 * Changes who sees a combatant. Its first reveal takes the "(hidden 1)" out of
 * its name, or the players learn that it was there all along.
 */
export function setVisibility(
  encounter: Encounter,
  combatantId: string,
  vitalsVisibility: VitalsVisibility,
): Encounter {
  const spawnCounts = { ...encounter.spawnCounts };
  const next = updateParticipant(encounter, combatantId, (p) => {
    if (vitalsVisibility === "HIDDEN" || !HIDDEN_NUMBER.test(p.label)) {
      return { ...p, vitalsVisibility };
    }
    const before = spawnCounts[p.entityId] ?? 0;
    spawnCounts[p.entityId] = before + 1;
    const name = p.label.replace(HIDDEN_NUMBER, "");
    return {
      ...p,
      vitalsVisibility,
      label: before === 0 ? name : `${name} ${before + 1}`,
    };
  });
  return { ...next, spawnCounts };
}

/** Counts the numbers given out, next to the spawn counts. Not an entity id. */
const UNKNOWN_COUNTER = "#unknown";

/**
 * Gives each masked combatant the number that a player who can't name it reads.
 * It is stored, because a number from the turn order moves to another creature
 * when the order changes.
 */
export function numberMasked(encounter: Encounter): Encounter {
  const needsNumber = (p: CombatParticipantView) =>
    p.vitalsVisibility === "MASKED" && p.state.unknownNumber === undefined;
  if (!encounter.participants.some(needsNumber)) return encounter;

  let count = encounter.spawnCounts[UNKNOWN_COUNTER] ?? 0;
  return {
    ...encounter,
    participants: encounter.participants.map((p) =>
      needsNumber(p)
        ? { ...p, state: { ...p.state, unknownNumber: ++count } }
        : p,
    ),
    spawnCounts: { ...encounter.spawnCounts, [UNKNOWN_COUNTER]: count },
  };
}

export function advanceTurn(encounter: Encounter): Encounter {
  const next = (encounter.currentIndex + 1) % encounter.participants.length;
  return {
    ...encounter,
    currentIndex: next,
    round: encounter.round + (next === 0 ? 1 : 0),
  };
}

/** The acting combatant keeps the turn, unless the fight restarts its order. */
export function reorder(
  encounter: Encounter,
  combatantIds: readonly string[],
  startFromTop: boolean,
): Encounter {
  const byId = new Map(encounter.participants.map((p) => [p.combatantId, p]));
  if (
    combatantIds.length !== byId.size ||
    new Set(combatantIds).size !== byId.size ||
    combatantIds.some((id) => !byId.has(id))
  ) {
    throw new ValidationError(
      "Reordering must reference exactly the current set of participants.",
    );
  }
  if (startFromTop && encounter.round !== 1) {
    throw new ValidationError(
      "Only a fight in its first round can restart at the top of the order.",
    );
  }
  const acting = encounter.participants[encounter.currentIndex]!.combatantId;
  return {
    ...encounter,
    participants: combatantIds.map((id) => byId.get(id)!),
    currentIndex: startFromTop ? 0 : combatantIds.indexOf(acting),
  };
}

export function removeParticipant(
  encounter: Encounter,
  combatantId: string,
): Encounter {
  const index = encounter.participants.findIndex(
    (p) => p.combatantId === combatantId,
  );
  if (index < 0) {
    throw new ValidationError("That combatant is not in this fight.");
  }
  if (encounter.participants.length === 1) {
    throw new ValidationError(
      "End the combat instead of removing its last participant.",
    );
  }
  const participants = encounter.participants.filter((_, i) => i !== index);
  const currentIndex =
    index < encounter.currentIndex
      ? encounter.currentIndex - 1
      : encounter.currentIndex;
  // The last in the order was acting, so its turn passes to the next round.
  const wrapped = currentIndex >= participants.length;
  return {
    ...encounter,
    participants,
    currentIndex: wrapped ? 0 : currentIndex,
    round: encounter.round + (wrapped ? 1 : 0),
  };
}

export function updateParticipant(
  encounter: Encounter,
  combatantId: string,
  update: (participant: CombatParticipantView) => CombatParticipantView,
): Encounter {
  if (!encounter.participants.some((p) => p.combatantId === combatantId)) {
    throw new ValidationError("That combatant is not in this fight.");
  }
  return {
    ...encounter,
    participants: encounter.participants.map((p) =>
      p.combatantId === combatantId ? update(p) : p,
    ),
  };
}

export function vigorBand(current: number, max: number): string {
  if (current <= 0) return "down";
  if (current >= max) return "unhurt";
  return current * 2 > max ? "hurt" : "badly hurt";
}

/** Never null: a card reads null as "not masked" and shows the sheet's numbers. */
function bandOf(
  current: EntityFieldValue | undefined,
  max: EntityFieldValue | undefined,
): string {
  if (typeof current !== "number") return "unknown";
  if (current <= 0) return "down";
  return typeof max === "number" && max > 0
    ? vigorBand(current, max)
    : "unknown";
}

export const VITALS_KEYS = ["vigorCurrent", "vigorMax"];

/**
 * What one viewer may read. The stored encounter names every combatant by its
 * entity id, so this fails closed:
 *
 * - HIDDEN combatants disappear.
 * - An entity the viewer can't see disappears too, unless it is MASKED. Then
 *   the row stays, but without its id, its type, or its default name.
 * - MASKED numbers become a word.
 * - Spawn counts, which count hidden combatants, go.
 */
export function redactEncounter(
  encounter: Encounter,
  viewer: PluginStateViewer,
): Encounter {
  if (viewer.seesHiddenContent) return encounter;

  const acting = encounter.participants[encounter.currentIndex]?.combatantId;
  // An encounter stored before the numbers were has them from here.
  const participants = numberMasked(encounter).participants.flatMap(
    (participant) => {
      const { vitalsVisibility } = participant;
      const known = viewer.canSeeEntity(participant.entityId);
      if (vitalsVisibility === "HIDDEN") return [];
      if (!known && vitalsVisibility !== "MASKED") return [];
      if (vitalsVisibility === "VISIBLE") return [participant];

      const { vigorCurrent, vigorMax } = participant.overrides;
      const masked: CombatParticipantView = {
        ...participant,
        overrides: Object.fromEntries(
          Object.entries(participant.overrides).filter(
            ([key]) => !VITALS_KEYS.includes(key),
          ),
        ),
        vitalsBand:
          encounter.maskStyle === "UNKNOWN"
            ? "unknown"
            : bandOf(vigorCurrent, vigorMax),
      };
      if (known) return [masked];

      return [
        {
          ...masked,
          entityId: participant.combatantId,
          entityType: "",
          overrides: {},
          label:
            participant.state.customLabel === true
              ? participant.label
              : `Unknown combatant ${String(participant.state.unknownNumber)}`,
        },
      ];
    },
  );

  return {
    ...encounter,
    participants,
    currentIndex: participants.findIndex((p) => p.combatantId === acting),
    spawnCounts: {},
  };
}
